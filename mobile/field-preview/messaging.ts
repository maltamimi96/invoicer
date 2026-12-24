import type {
  Activity,
  ActivityRequest,
} from "../src/field-preview/activityRules";
export type LocalMedia = {
  uri: string;
  name: string;
  mime: string;
  bytes: number;
  duration?: number;
};
export type Target = { kind: "job" | "staff"; id: string };
export type Destination = Target & { label: string; hint: string };
export type Ref = {
  kind: "person" | "job" | "staff" | "task" | "material";
  id: string;
};
export type Choice = Ref & { label: string; hint: string };
export type Attachment = Omit<LocalMedia, "uri"> & { path: string };
export type Message = {
  id: string;
  author: string;
  authorId?: string;
  portrait?: string;
  mine: boolean;
  content: string;
  created_at: string;
  reply_id?: string | null;
  file?: Attachment | null;
  refs?: Ref[];
  forwarded?: boolean;
  reactions?: { emoji: string; count: number; mine: boolean }[];
};
export type Outgoing = {
  body: string;
  replyId?: string;
  file?: LocalMedia;
  refs: Ref[];
};
export type RichProps = {
  watch?: WatchChat;
  scope: string;
  latestId: () => Promise<string | null>;
  status: (request: ActivityRequest) => Promise<Activity>;
  markVisible: (ids: string[]) => Promise<void>;
  lostAccess: () => void;
  target: Target;
  messages: Message[];
  writable: boolean;
  disabled: boolean;
  // A verified job chat can accept local text while related tools are pending.
  draftOnly?: boolean;
  loading: boolean;
  destinations: Destination[];
  choices: Choice[];
  focusId?: string;
  history?: {
    older: boolean;
    reading: boolean;
    pending: boolean;
    move: (way: "older" | "newer" | "latest") => void;
  };
  requestId: () => string;
  refresh: () => Promise<void>;
  send: (draft: Outgoing, key: string) => Promise<string>;
  forward: (msg: Message, to: Destination, key: string) => Promise<void>;
  react: (id: string, emoji: string | null) => Promise<void>;
  download: (file: Attachment) => Promise<LocalMedia>;
  openRef: (choice: Choice) => void;
  prepareOrder?: (text: string) => void;
  createTask?: (text: string) => void;
  openJob?: (section: "Overview" | "Tasks" | "Materials") => void;
  onDraft: (dirty: boolean, busy: boolean) => void;
};

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Business } from "./access";
export type ChatAlert = {
  id: string;
  kind: Target["kind"];
  thread_id: string;
  message_id: string;
  event: string;
  created_at: string;
};
type Detail = Pick<
  Message,
  "id" | "reply_id" | "file" | "refs" | "forwarded" | "reactions"
>;
type MediaIO = {
  saveMedia: (
    bytes: ArrayBuffer,
    meta: Omit<LocalMedia, "uri">,
  ) => Promise<LocalMedia>;
  readMedia: (file: LocalMedia) => Promise<ArrayBuffer>;
  cleanupMedia: (file: LocalMedia) => void;
};
export type Messaging = ReturnType<typeof createMessaging>;
export type MessagingContext = {
  alerts?: ChatAlert[];
  recent?: import("./recentText").RecentText;
  api: Messaging;
  purge?: (target: Target) => void;
  destinations: Destination[];
  choices: Choice[];
  focus?: { target: Target; id: string };
  onRead: (ids: string[]) => void;
  navigate: (to: Target) => void;
  orderForJob?: (id: string, text: string) => void;
};
const extension: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/pdf": "pdf",
  "audio/mp4": "m4a",
};
const bucket = "field-chat";
function checked(error: { code?: string } | null) {
  if (!error) return;
  if (error.code === "P0002") throw Error("UPLOAD");
  if (["42501", "PGRST301"].includes(error.code || "")) throw Error("ACCESS");
  if (["PGRST202", "PGRST205", "42P01"].includes(error.code || ""))
    throw Error("UNAVAILABLE");
  if (["22023", "23514", "23505"].includes(error.code || ""))
    throw Error("INVALID");
  throw Error("REQUEST");
}
async function buffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      reader.result instanceof ArrayBuffer
        ? resolve(reader.result)
        : reject(Error("REQUEST"));
    reader.onerror = () => reject(Error("REQUEST"));
    reader.readAsArrayBuffer(blob);
  });
}
export type ChatSignal =
  | { event: "ready" | "offline" }
  | (Target & { event: "message" | "typing" | "receipt" });
type Listener = (signal: ChatSignal) => void;
export type WatchChat = (listener: Listener) => () => void;

// Inbox and open thread share one authenticated subscription. Its payload
// can only invalidate a view. Read all content and status via the normal API.
let channelNumber = 0;
function chatFeed(
  client: SupabaseClient,
  businessId: string,
  current: () => boolean,
): WatchChat {
  const listeners = new Set<Listener>();
  let channel: ReturnType<SupabaseClient["channel"]> | undefined;
  let connected = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  function emit(signal: ChatSignal) {
    if (current()) listeners.forEach((fn) => fn(signal));
  }
  function close() {
    const old = channel;
    channel = undefined;
    connected = false;
    if (old) void client.removeChannel(old).catch(() => {});
  }
  function reconnect() {
    close();
    emit({ event: "offline" });
    if (listeners.size && current()) {
      retry = setTimeout(
        connect,
        Math.min(30000, 1000 * 2 ** Math.min(failures++, 5)),
      );
    }
  }
  function connect() {
    retry = undefined;
    if (!listeners.size || !current() || typeof client.channel !== "function")
      return;
    try {
      // Unique across quick background / foreground transitions while an
      // earlier channel can still be leaving on the same Supabase client.
      const live = client.channel("field-chat-" + ++channelNumber);
      channel = live;
      const recent = new Set<string>();
      const valid = () => channel === live && current();
      // Joining the channel can precede the database listener. Catch up
      // after both are ready, including when only the listener recovers.
      let joined = false;
      let listening = false;
      function ready() {
        if (!joined || !listening || connected || !valid()) return;
        connected = true;
        failures = 0;
        emit({ event: "ready" });
      }
      live
        .on("system", {}, (notice) => {
          if (!valid() || notice?.extension !== "postgres_changes") return;
          listening = notice.status === "ok";
          if (listening) ready();
          else if (connected) {
            connected = false;
            emit({ event: "offline" });
          }
        })
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "field_chat_signals",
            filter: "business_id=eq." + businessId,
          },
          (change) => {
            if (
              !valid() ||
              (change.eventType !== "INSERT" && change.eventType !== "UPDATE")
            )
              return;
            const row = change.new;
            if (
              !row ||
              row.business_id !== businessId ||
              (row.kind !== "staff" && row.kind !== "job") ||
              !["message", "typing", "receipt"].includes(row.event) ||
              typeof row.thread_id !== "string" ||
              !row.thread_id ||
              typeof row.nonce !== "string" ||
              !row.nonce ||
              recent.has(row.nonce)
            )
              return;
            recent.add(row.nonce);
            if (recent.size > 128) recent.delete(recent.values().next().value!);
            emit({ kind: row.kind, id: row.thread_id, event: row.event });
          },
        )
        .subscribe((state) => {
          if (!valid()) return;
          if (state === "SUBSCRIBED") {
            joined = true;
            ready();
          } else {
            reconnect();
          }
        });
    } catch {
      reconnect();
    }
  }
  return (fn) => {
    listeners.add(fn);
    if (!channel && !retry) connect();
    else if (connected && current()) fn({ event: "ready" });
    return () => {
      listeners.delete(fn);
      if (listeners.size) return;
      clearTimeout(retry);
      retry = undefined;
      failures = 0;
      close();
    };
  };
}

export function createMessaging(
  client: SupabaseClient,
  uid: string,
  business: Business,
  current: () => boolean,
  requestId: () => string,
  media: MediaIO,
  page?: typeof import("./history").messagePage,
) {
  const bid = business.id;
  function active(write = false) {
    if (!current() || (write && business.role === "viewer"))
      throw Error("ACCESS");
  }
  async function rpc<T>(
    fn: string,
    params: Record<string, unknown>,
    write = false,
  ): Promise<T> {
    active(write);
    const { data, error } = await client.rpc(fn, {
      p_business_id: bid,
      ...params,
    });
    active(write);
    checked(error);
    return data as T;
  }
  const scope = (t: Target) => ({ p_kind: t.kind, p_thread_id: t.id });
  async function download(t: Target, file: Attachment) {
    active();
    if (
      !file.path.startsWith([bid, t.kind, t.id, ""].join("/")) ||
      file.path.includes("..") ||
      !extension[file.mime] ||
      !(file.bytes > 0 && file.bytes <= 8388608)
    )
      throw Error("INVALID");
    const { data, error } = await client.storage
      .from(bucket)
      .download(file.path);
    active();
    if (error || !data || data.size !== file.bytes) throw Error("REQUEST");
    const bytes = await buffer(data);
    active();
    const local = await media.saveMedia(bytes, {
      mime: file.mime,
      name: file.name,
      bytes: file.bytes,
      duration: file.duration,
    });
    if (!current()) {
      media.cleanupMedia(local);
      throw Error("ACCESS");
    }
    return local;
  }
  async function send(
    t: Target,
    draft: Outgoing,
    key: string,
    source?: { kind: Target["kind"]; thread_id: string; message_id: string },
  ) {
    active(true);
    let receiptOnly = false;
    let file: Attachment | null = null;
    const local = draft.file;
    if (local) {
      const ext = extension[local.mime];
      if (!ext || !(local.bytes > 0 && local.bytes <= 8388608))
        throw Error("INVALID");
      const bytes = await media.readMedia(local);
      active(true);
      if (bytes.byteLength !== local.bytes) throw Error("INVALID");
      const path = [bid, t.kind, t.id, uid, key + "." + ext].join("/");
      const { error } = await client.storage.from(bucket).upload(path, bytes, {
        contentType: local.mime,
        upsert: false,
        cacheControl: "0",
      });
      active(true);
      // Retry the original request, never overwrite a previous upload.
      if (
        error &&
        !["statusCode", "status", "error", "code", "message"].some((k) =>
          [
            "409",
            "Duplicate",
            "ResourceAlreadyExists",
            "The resource already exists",
          ].includes(String(Reflect.get(error, k))),
        )
      )
        receiptOnly = true;
      file = {
        path,
        bytes: local.bytes,
        mime: local.mime,
        name: local.name,
        ...(local.duration != null
          ? { duration: Math.round(local.duration * 1000) / 1000 }
          : {}),
      };
    }
    const result = await rpc<string>(
      "field_send_message",
      {
        ...scope(t),
        p_request_id: key,
        p_body: draft.body.trim(),
        p_reply_id: draft.replyId ?? null,
        p_file: file,
        p_refs: draft.refs.map(({ id, kind }) => ({ id, kind })),
        p_forward: source ?? null,
        p_receipt_only: receiptOnly,
      },
      true,
    );
    if (typeof result !== "string" || !result) throw Error("REQUEST");
    return { id: result, file };
  }
  return {
    uid,
    businessId: bid,
    watch: chatFeed(client, bid, current),
    requestId,
    send,
    download,
    async forward(from: Target, msg: Message, dest: Target, key: string) {
      active(true);
      if (from.id === dest.id && from.kind === dest.kind)
        throw Error("INVALID");
      const file = msg.file ? await download(from, msg.file) : undefined;
      try {
        await send(dest, { body: "", file, refs: [] }, key, {
          kind: from.kind,
          thread_id: from.id,
          message_id: msg.id,
        });
      } finally {
        if (file) media.cleanupMedia(file);
      }
    },
    async history(t: Target, cursor: Message, way: "older" | "newer") {
      active();
      if (!page) throw Error("UNAVAILABLE");
      const messages = await page(client, uid, bid, t, cursor, way);
      active();
      return messages;
    },
    async details(t: Target, ids: string[]) {
      const rows = await rpc<Detail[]>("field_message_details", {
        ...scope(t),
        p_message_ids: ids,
      });
      if (!Array.isArray(rows)) throw Error("REQUEST");
      return rows;
    },
    react: (t: Target, id: string, emoji: string | null) =>
      rpc<void>(
        "field_react",
        { ...scope(t), p_message_id: id, p_emoji: emoji },
        true,
      ),
    // Read one ID, never message bodies. The usual identity, role and
    // participant checks still run before updating the conversation.
    async latestId(t: Target): Promise<string | null> {
      active();
      if (!t.id || (t.kind !== "job" && t.kind !== "staff"))
        throw Error("INVALID");
      const job = t.kind === "job";
      const { data, error } = await client
        .from(job ? "work_order_updates" : "staff_conversation_messages")
        .select("id")
        .eq("business_id", bid)
        .eq(job ? "work_order_id" : "conversation_id", t.id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .limit(1);
      active();
      checked(error);
      if (
        !Array.isArray(data) ||
        data.length > 1 ||
        (data.length && typeof data[0]?.id !== "string")
      )
        throw Error("REQUEST");
      return data[0]?.id ?? null;
    },
    async status(t: Target, request: ActivityRequest) {
      const result = await rpc<Activity>(
        "field_chat_status",
        {
          ...scope(t),
          p_message_ids: request.mine,
          p_delivered: request.delivered,
          p_seen: request.seen,
          p_typing: request.typing,
        },
        request.typing === true,
      );
      if (!Array.isArray(result?.receipts) || !Array.isArray(result?.typing))
        throw Error("REQUEST");
      return result;
    },
    delivered: (ids: string[]) =>
      rpc<void>("field_chat_delivered", { p_alert_ids: ids }),
    async alerts() {
      const rows = await rpc<ChatAlert[]>("field_alerts", {});
      if (!Array.isArray(rows)) throw Error("REQUEST");
      return rows;
    },
    read: (t: Target, ids: string[]) =>
      rpc<void>("field_read_alerts", { ...scope(t), p_message_ids: ids }),
    device: (token: string, enabled: boolean) =>
      rpc<void>("field_push_device", { p_token: token, p_enabled: enabled }),
  };
}
export type BridgeProps = Pick<
  RichProps,
  | "target"
  | "messages"
  | "writable"
  | "disabled"
  | "draftOnly"
  | "loading"
  | "refresh"
  | "onDraft"
  | "prepareOrder"
  | "createTask"
  | "openJob"
> & {
  context: MessagingContext;
  stale?: boolean;
  extra: Choice[];
  revocation: () => void;
};
export type ThreadConfig = MessagingContext & {
  Thread: React.ComponentType<BridgeProps>;
};
export type AlertProps = {
  inbox?: boolean;
  activeThread?: Target;
  openCount: number;
  api: Messaging;
  destinations: Destination[];
  open: (t: Target, messageId: string) => void;
  onAlerts: (rows: ChatAlert[]) => void;
  readIds: ReadonlySet<string>;
  hidden: boolean;
};
export type Integration = {
  purge?: (target: Target) => void;
  api: Messaging;
  Thread: React.ComponentType<BridgeProps>;
  Notifications: React.ComponentType<AlertProps>;
};
