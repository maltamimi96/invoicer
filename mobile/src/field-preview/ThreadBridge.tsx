import React, { useEffect, useRef, useState } from "react";
import ChatOpening from "./ChatOpening";
import { AppState, Pressable, Text, View } from "react-native";
import type {
  BridgeProps,
  Choice,
  Message,
} from "../../field-preview/messaging";
import { revokeConversation } from "./conversationStore";
import RichThread from "./RichThread";

export default function ThreadBridge(props: BridgeProps) {
  const { api } = props.context;
  return (
    <BoundThread
      key={[api.uid, api.businessId, props.target.kind, props.target.id].join(
        ".",
      )}
      {...props}
    />
  );
}
function BoundThread(props: BridgeProps) {
  const { target, context, extra, messages: live, refresh, openJob } = props;
  const { api, focus } = context;
  const [details, set] = useState<Map<string, Partial<Message>> | null>(null);
  const [failed, fail] = useState("");
  const [version, bump] = useState(0);
  const [info, setInfo] = useState<Choice | null>(null);
  useEffect(() => {
    if (!info) return;
    const t = setTimeout(() => setInfo(null), 3500);
    return () => clearTimeout(t);
  }, [info]);
  const serial = useRef(0);
  const latest = useRef(props);
  latest.current = props;
  const [past, page] = useState<Message[] | null>(null);
  const messages = past || live;
  const [paging, setPaging] = useState(false);
  const [atStart, noEarlier] = useState(false);
  const [pageError, setPageError] = useState("");
  const ticket = useRef(0);
  useEffect(
    () => () => {
      ticket.current++;
    },
    [],
  );
  function lost() {
    context.recent?.forget(target);
    ticket.current++;
    revokeConversation(
      [api.uid, api.businessId, target.kind, target.id].join("."),
    );
    latest.current.revocation();
  }
  function toLatest() {
    ticket.current++;
    page(null);
    setPaging(false);
    noEarlier(false);
    setPageError("");
  }
  async function move(way: "older" | "newer" | "latest") {
    if (way === "latest") {
      toLatest();
      return;
    }
    if (paging || !messages.length || props.disabled || props.loading) return;
    setPaging(true);
    setPageError("");
    const n = ++ticket.current;
    const older = way === "older",
      anchor = messages[older ? 0 : messages.length - 1];
    try {
      const batch = await api.history(target, anchor, way);
      if (n !== ticket.current || latest.current.disabled) return;
      if (!batch.length) {
        if (older) noEarlier(true);
        else toLatest();
        return;
      }
      // Keep one boundary row for an unambiguous handoff between pages.
      const rows = older
        ? [...batch.slice(-99), anchor]
        : [anchor, ...batch.slice(0, 99)];
      const metadata = await api.details(
        target,
        rows.map((m) => m.id),
      );
      if (n !== ticket.current || latest.current.disabled) return;
      const people = new Map(
        latest.current.context.choices
          .filter((c) => c.kind === "person")
          .map((c) => [c.id, c.label]),
      );
      if (!older && rows.at(-1)?.id === latest.current.messages.at(-1)?.id) {
        toLatest();
        return;
      }
      set(new Map(metadata.map((m) => [m.id, m])));
      noEarlier(older && batch.length < 100);
      page(
        rows.map((m) => ({
          ...m,
          author: (m.authorId && people.get(m.authorId)) || m.author,
        })),
      );
    } catch (e) {
      if (n !== ticket.current) return;
      if (e instanceof Error && e.message === "ACCESS") {
        lost();
        return;
      }
      setPageError("Couldn’t load that page. Try again.");
    } finally {
      if (n === ticket.current) setPaging(false);
    }
  }
  React.useLayoutEffect(
    () => () => {
      serial.current++;
    },
    [],
  );
  const ids = messages.map((m) => m.id).join(",");
  useEffect(() => {
    const seq = ++serial.current;
    const visible = ids ? ids.split(",") : [];
    async function sync() {
      if (props.loading) return;
      const remember =
        !past && !props.stale ? context.recent?.begin(target) : undefined;
      try {
        const result = await api.details(target, visible);
        if (seq !== serial.current) return;
        const metadata = new Map(result.map((row) => [row.id, row]));
        if (
          !latest.current.loading &&
          !latest.current.stale &&
          latest.current.context.recent === context.recent &&
          latest.current.messages.map((m) => m.id).join(",") === ids &&
          AppState.currentState === "active"
        )
          remember?.(
            latest.current.messages.map((m) => ({
              ...m,
              ...metadata.get(m.id),
            })),
          );
        set(metadata);
        fail("");
      } catch (e) {
        if (seq !== serial.current) return;
        context.recent?.forget(target);
        if (e instanceof Error && e.message === "ACCESS") {
          set(null);
          lost();
          return;
        }
        fail(
          e instanceof Error && e.message === "UNAVAILABLE"
            ? "Messaging is not enabled on this server."
            : "Couldn’t refresh message details. Retry before sending.",
        );
      }
    }
    void sync();
    return () => {
      serial.current++;
    };
  }, [
    api,
    target.kind,
    target.id,
    ids,
    version,
    props.loading,
    context.recent,
    props.stale,
  ]);
  async function run<T>(fn: () => Promise<T>) {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof Error && e.message === "ACCESS") void refresh();
      throw e;
    }
  }
  const choices = Array.from(
    new Map(
      [...extra, ...context.choices].map((c) => [c.kind + ":" + c.id, c]),
    ).values(),
  );
  // The RPC returns the committed message ID. Keep the sender's own content
  // visible until the authorised transcript and its file metadata catch up.
  // Never use these echoes as pagination cursors or persist them as history.
  const [sent, setSent] = useState<Message[]>([]);
  const attached = useRef(true);
  const expected = useRef<string | null>(null);
  const syncing = useRef(false),
    repeat = useRef(false);
  React.useLayoutEffect(() => {
    attached.current = true;
    return () => {
      attached.current = false;
    };
  }, []);
  useEffect(() => {
    if (!sent.length) return;
    if (props.stale) {
      setSent([]);
      return;
    }
    if (past) return;
    const remaining = sent.filter((m) => !details?.has(m.id));
    if (remaining.length !== sent.length) setSent(remaining);
  }, [details, sent, past, props.stale]);
  const rich = React.useMemo(() => {
    const pending = new Map(
      (past || props.stale ? [] : sent).map((m) => [m.id, m]),
    );
    const rows = messages.map((m) => {
      const ack = pending.get(m.id);
      pending.delete(m.id);
      return {
        ...m,
        ...(details?.get(m.id) ??
          (ack && { file: ack.file, refs: ack.refs, reply_id: ack.reply_id })),
      };
    });
    return [...rows, ...pending.values()].slice(-100);
  }, [messages, details, sent, past, props.stale]);
  async function reconcile(id?: string) {
    if (!attached.current || AppState.currentState !== "active") return;
    if (syncing.current) {
      if (id) expected.current = id;
      else repeat.current = true;
      return;
    }
    syncing.current = true;
    try {
      do {
        repeat.current = false;
        await latest.current.refresh();
        // An inbox alert or a send acknowledgement may name a message
        // already included in the response to an earlier socket signal.
        const wanted = expected.current;
        expected.current = null;
        if (wanted && !latest.current.messages.some((m) => m.id === wanted))
          repeat.current = true;
      } while (
        repeat.current &&
        attached.current &&
        AppState.currentState === "active" &&
        !latest.current.stale
      );
    } finally {
      syncing.current = false;
    }
  }
  // Alerts have already passed the business and membership checks. Use them
  // only as hints to reread this thread. They never advance the read receipt.
  const alert = context.alerts?.find(
    (a) => a.kind === target.kind && a.thread_id === target.id,
  );
  const signalled = useRef("");
  useEffect(() => {
    if (
      !alert ||
      signalled.current === alert.id ||
      !details ||
      past ||
      props.disabled ||
      props.loading ||
      AppState.currentState !== "active"
    )
      return;
    signalled.current = alert.id;
    if (
      !live.some((m) => m.id === alert.message_id) &&
      (!live.length ||
        Date.parse(alert.created_at) >= Date.parse(live.at(-1)!.created_at))
    )
      void reconcile(alert.message_id).catch(() => {});
  }, [alert?.id, !!details, !!past, props.disabled, props.loading]);
  function openRef(c: Choice) {
    if (c.kind === "person") {
      setInfo(c);
      return;
    }
    if (c.kind === "task" || c.kind === "material") {
      if (openJob) openJob(c.kind === "task" ? "Tasks" : "Materials");
      else setInfo(c);
      return;
    }
    if (c.kind === target.kind && c.id === target.id) {
      if (c.kind === "job") openJob?.("Overview");

      return;
    }
    context.navigate({ kind: c.kind, id: c.id });
  }
  const count = messages.length;
  const focused =
    focus?.target.kind === target.kind && focus.target.id === target.id
      ? focus.id
      : undefined;
  return (
    <View style={{ flex: 1, backgroundColor: "#f5f7fa" }}>
      {info && (
        <Pressable onPress={() => setInfo(null)}>
          <Text style={{ textAlign: "center", padding: 7, color: "#162339" }}>
            {info.label} · {info.hint}
          </Text>
        </Pressable>
      )}
      {!!pageError && <Text accessibilityRole="alert">{pageError}</Text>}
      {!past &&
        focused &&
        count === 100 &&
        !messages.some((m) => m.id === focused) && (
          <Text style={{ color: "#754521", padding: 8 }}>
            That message is outside the latest 100 messages.
          </Text>
        )}
      {!!failed && (
        <Pressable
          accessibilityRole="button"
          onPress={() => bump((n) => n + 1)}
          style={{ padding: 14, backgroundColor: "#fff1ee" }}
        >
          <Text style={{ color: "#a82a19" }}>{failed} Tap to retry.</Text>
        </Pressable>
      )}
      {details ? (
        <RichThread
          watch={api.watch}
          latestId={() => api.latestId(target)}
          status={(request) => api.status(target, request)}
          history={{
            reading: !!past,
            older: !atStart && messages.length === 100,
            pending: paging,
            move,
          }}
          lostAccess={lost}
          markVisible={async (ids) => {
            await api.read(target, ids);
            if (
              latest.current.target.id === target.id &&
              latest.current.target.kind === target.kind
            )
              context.onRead(ids);
          }}
          scope={api.uid + "." + api.businessId}
          target={target}
          messages={rich}
          writable={props.writable}
          disabled={props.disabled || !!failed}
          draftOnly={props.draftOnly && !failed}
          loading={props.loading}
          destinations={context.destinations.filter(
            (t) => t.kind !== target.kind || t.id !== target.id,
          )}
          choices={choices}
          focusId={focused}
          requestId={api.requestId}
          refresh={reconcile}
          onDraft={props.onDraft}
          send={async (d, key) => {
            const { id, file } = await run(() => api.send(target, d, key));
            if (attached.current) {
              if (past) toLatest();
              const confirmed: Message = {
                id,
                file,
                authorId: api.uid,
                author: "You",
                mine: true,
                content: d.body.trim() || file?.name || "",
                created_at: new Date().toISOString(),
                refs: d.refs,
                reply_id: d.replyId,
              };
              setSent((old) =>
                [...old.filter((m) => m.id !== id), confirmed].slice(-100),
              );
              void reconcile(id).catch(() => {});
            }
            return id;
          }}
          react={async (id, emoji) => {
            await run(() => api.react(target, id, emoji));
            bump((n) => n + 1);
          }}
          forward={(msg, to, key) =>
            run(() => api.forward(target, msg, to, key))
          }
          download={(file) => run(() => api.download(target, file))}
          openRef={openRef}
          createTask={props.createTask}
          prepareOrder={props.prepareOrder}
          openJob={openJob}
        />
      ) : (
        !failed && (
          <ChatOpening
            recent={props.stale ? undefined : context.recent}
            target={target}
          />
        )
      )}
    </View>
  );
}
