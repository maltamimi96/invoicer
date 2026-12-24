import type { PurchaseSnapshot } from "../src/field-preview/purchasingRules";
import type { DispatchSnapshot } from "../src/field-preview/dispatchRules";
import type { Attachment } from "./messaging";

export type FileSnapshot = {
  folders: { id: string; name: string }[];
  files: {
    id: string;
    file: Attachment;
    created_at: string;
    folder_id: string | null;
    caption: string;
  }[];
  truncated: boolean;
};

type Operation<T> = (
  jobId: string,
  action: string,
  payload: Record<string, unknown>,
) => Promise<T>;
export type RoomData = {
  role: string;
  job: {
    number: string;
    title: string;
    property_address: string | null;
    description: string | null;
    scheduled_date: string | null;
    status: string;
    worker_notes: string | null;
  };
  messages: {
    id: string;
    author: string;
    authorId?: string;
    portrait?: string;
    mine: boolean;
    content: string;
    created_at: string;
  }[];
  tasks: {
    id: string;
    title: string;
    due_date: string | null;
    assignee: string | null;
    status: string;
    canUpdate: boolean;
    updated_at: string;
  }[];
  people: { id: string; name: string }[];
  materials: {
    id: string;
    name: string;
    qty: number;
    unit: string | null;
    unit_cost?: number;
  }[];
  currency: string;
  canPost: boolean;
  canAssign: boolean;
};
export type RoomAPI = {
  purchasing?: Operation<PurchaseSnapshot>;
  dispatch?: Operation<DispatchSnapshot | true>;
  files?: Operation<FileSnapshot | { id: string } | true>;
  transcript?: (jobId: string) => Promise<RoomData["messages"]>;
  load: (jobId: string, onChat?: (chat: RoomData) => void) => Promise<RoomData>;
  post: (jobId: string, text: string, requestId: string) => Promise<void>;
  createTask: (
    jobId: string,
    title: string,
    assigneeId: string | null,
    dueDate: string | null,
    requestId: string,
  ) => Promise<void>;
  setDone: (
    jobId: string,
    taskId: string,
    updatedAt: string,
    done: boolean,
  ) => Promise<void>;
  draft: (
    title: string,
    address: string,
    date: string | null,
    key: string,
  ) => Promise<import("./access").AccountData["jobs"][number]>;
  requestId: () => string;
};

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  accountBusinesses,
  chatBusiness,
  publicArtwork,
  type Business,
} from "./access";

const denied = (): never => {
  throw new Error("ACCESS");
};
function checked(value: string, max: number) {
  const clean = value.trim();
  if (!clean || clean.length > max || clean.includes("\0"))
    throw Error("INVALID");
  return clean;
}
function validDate(value: string | null) {
  if (value === null) return;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw Error("INVALID");
}
const isManager = (role: string) => role === "owner" || role === "admin";
export function jobRoom(
  client: SupabaseClient,
  uid: string,
  business: Business,
  current: () => boolean,
  requestId: () => string,
): RoomAPI {
  const bid = business.id;
  // Reuse only the selected job's verified profile snapshot. Message rows
  // contain a sender-supplied label which must never establish identity.
  let authors: {
    jobId: string;
    names: Map<string, string>;
    portraits: Map<string, string>;
  } | undefined;
  function active() {
    if (!current()) denied();
  }
  async function context(id: string) {
    active();
    const verified = chatBusiness(client, uid, business);
    const role = business.role;
    const manager = isManager(role);
    const [
      company,
      { data: row },
      { data: links },
      { data: profiles },
      { data: members },
    ] = await Promise.all([
      verified,
      client
        .from("work_orders")
        .select(
          "number,title,status,description,property_address,scheduled_date,worker_notes,assigned_to_profile_id",
        )
        .eq("id", id)
        .eq("business_id", bid)
        .maybeSingle()
        .throwOnError(),
      client
        .from("work_order_assignments")
        .select("member_profile_id")
        .eq("work_order_id", id)
        .eq("business_id", bid)
        .throwOnError(),
      client
        .from("member_profiles")
        .select("id,user_id,name,avatar_url")
        .eq("business_id", bid)
        .eq("is_active", true)
        .throwOnError(),
      manager
        ? verified.then(() => {
            active();
            return client
              .from("business_members")
              .select("user_id,email,role")
              .eq("business_id", bid)
              .eq("status", "active")
              .throwOnError();
          })
        : { data: [] },
    ]);
    active();
    if (!row) return denied();
    const { assigned_to_profile_id, ...job } = row;
    const assigned = new Set(links.map((l) => l.member_profile_id));
    if (assigned_to_profile_id) assigned.add(assigned_to_profile_id);
    const workers = new Set(
      profiles
        .filter((p) => p.user_id && assigned.has(p.id))
        .map((p) => p.user_id),
    );
    if (role === "worker" && !workers.has(uid)) return denied();
    const names = new Map<string, string>(
      profiles
        .filter((p) => p.user_id && p.name)
        .map((p) => [p.user_id, p.name]),
    );
    const portraits = new Map<string, string>();
    for (const profile of profiles) {
      const uri = publicArtwork(client, profile.avatar_url, "logos");
      if (profile.user_id && uri) portraits.set(profile.user_id, uri);
    }
    const people = new Map<string, string>();
    if (manager) {
      people.set(
        company.user_id,
        names.get(company.user_id) || "Business owner",
      );
      for (const m of members) {
        if (
          m.user_id &&
          (["admin", "editor"].includes(m.role) ||
            (m.role === "worker" && workers.has(m.user_id)))
        ) {
          people.set(m.user_id, names.get(m.user_id) || m.email);
        }
      }
    }
    active();
    return {
      role,
      job,
      names,
      portraits,
      people,
      manager,
      currency: company.currency as string,
    };
  }
  // A retry may follow a successful write whose response was lost. Never upsert
  // against an existing message or task, and only accept an identical receipt.
  async function append(
    table: "tasks" | "work_order_updates",
    record: Record<string, string | null>,
  ) {
    active();
    const { data, error } = await client
      .from(table)
      .insert(record)
      .select("id")
      .single();
    if (!error && data?.id === record.id) return;
    if (error?.code !== "23505") throw Error("SAVE");
    const { data: receipt } = await client
      .from(table)
      .select(Object.keys(record).join(","))
      .eq("id", record.id)
      .eq("business_id", bid)
      .maybeSingle()
      .throwOnError();
    if (
      !receipt ||
      !Object.entries(record).every(([k, v]) => Reflect.get(receipt, k) === v)
    )
      throw Error("CONFLICT");
  }
  function operation<T>(
    fn: "field_purchasing" | "field_dispatch" | "field_job_files",
    allowed: string[],
  ): Operation<T> {
    return async (id, action, payload) => {
      active();
      if (!allowed.includes(action)) throw Error("INVALID");
      const manager = isManager(business.role);
      if (
        !manager &&
        (fn === "field_purchasing" ||
          (fn === "field_job_files" && action !== "load") ||
          (fn === "field_dispatch" &&
            (business.role !== "worker" || action === "save")))
      )
        return denied();
      // The RPC rechecks the live membership, job assignment and capability.
      const { data, error } = await client.rpc(fn, {
        p_business_id: bid,
        p_job_id: id,
        p_action: action,
        p_payload: payload,
      });
      active();
      if (error?.code === "42501" || error?.code === "PGRST301")
        return denied();
      // An older installation can lack the catalogue RPC. Check both current
      // membership and job visibility before allowing a local worksheet only.
      // Access errors, missing dependencies and write failures never qualify.
      if (
        fn === "field_purchasing" &&
        action === "load" &&
        error?.code === "PGRST202"
      ) {
        const verified = (await accountBusinesses(client, uid)).find(
          (b) => b.id === bid,
        );
        active();
        if (
          !verified ||
          verified.role !== business.role ||
          !isManager(verified.role)
        )
          return denied();
        const { data: job } = await client
          .from("work_orders")
          .select("id")
          .eq("business_id", bid)
          .eq("id", id)
          .maybeSingle()
          .throwOnError();
        active();
        if (job?.id !== id) return denied();
        throw Error("WORKSHEET_ONLY");
      }
      if (error?.code === "PGRST202" || error?.code === "42883")
        throw Error("UNAVAILABLE");
      if (
        error?.code === "PT409" ||
        error?.code === "40001" ||
        error?.code === "23505"
      )
        throw Error("CONFLICT");
      if (error?.code?.startsWith("22")) throw Error("INVALID");
      if (error || !data) throw Error("REQUEST");
      return data as T;
    };
  }
  const dispatch = operation<DispatchSnapshot | true>("field_dispatch", [
    "load",
    "save",
    "status",
    "task",
  ]);
  return {
    requestId,
    ...(isManager(business.role)
      ? {
          purchasing: operation<PurchaseSnapshot>("field_purchasing", [
            "load",
            "offer",
            "draft",
            "approve",
            "ordered",
            "receive",
            "cancel",
            "use",
          ]),
        }
      : {}),
    ...(isManager(business.role) || business.role === "worker"
      ? { dispatch }
      : {}),
    files: operation<FileSnapshot | { id: string } | true>("field_job_files", [
      "load",
      "create",
      "move",
    ]),
    async draft(text, address, date, key) {
      active();
      const title = checked(text, 160);
      const property_address = address.trim() ? checked(address, 400) : null;
      validDate(date);
      if (
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
          key,
        )
      )
        throw Error("INVALID");
      const verified = (await accountBusinesses(client, uid)).find(
        (b) => b.id === bid,
      );
      if (
        !verified ||
        verified.role !== business.role ||
        !isManager(verified.role)
      )
        return denied();
      const { data: b } = await client
        .from("businesses")
        .select("work_order_prefix")
        .eq("id", bid)
        .single()
        .throwOnError();
      // A separate namespace avoids racing the shared sequential counter on web.
      const number =
        (b.work_order_prefix || "WO") +
        "-M-" +
        key.replaceAll("-", "").slice(0, 12).toUpperCase();
      const job = {
        id: key,
        number,
        title,
        property_address,
        scheduled_date: date,
        status: "draft",
      };
      active();
      const { error } = await client
        .from("work_orders")
        .insert({ ...job, business_id: bid, user_id: uid });
      if (error && error.code !== "23505") throw Error("SAVE");
      const { data: receipt } = await client
        .from("work_orders")
        .select("id,number,title,property_address,status,scheduled_date")
        .eq("business_id", bid)
        .eq("user_id", uid)
        .eq("id", key)
        .maybeSingle()
        .throwOnError();
      active();
      if (
        !receipt ||
        !Object.entries(job).every(([k, v]) => Reflect.get(receipt, k) === v)
      )
        throw Error("CONFLICT");
      return job;
    },
    async transcript(id) {
      active();
      // Only the active conversation. The same authenticated role is required,
      // and field_message_details checks live assignment even for an empty job.
      const [, updates] = await Promise.all([
        chatBusiness(client, uid, business),
        client
          .from("work_order_updates")
          .select("id,author_user_id,content,created_at")
          .eq("business_id", bid)
          .eq("work_order_id", id)
          .order("created_at", { ascending: false })
          .order("id")
          .limit(100)
          .throwOnError(),
      ]);
      active();
      const { error, data } = await client.rpc("field_message_details", {
        p_business_id: bid,
        p_kind: "job",
        p_thread_id: id,
        p_message_ids: [],
      });
      active();
      if (error?.code === "42501" || error?.code === "PGRST301")
        return denied();
      if (error || !Array.isArray(data)) throw Error("LOAD");
      const verified = authors?.jobId === id ? authors : undefined;
      return updates.data.reverse().map((m) => ({
        id: m.id,
        authorId: m.author_user_id,
        author: verified?.names.get(m.author_user_id) || "Team member",
        portrait: verified?.portraits.get(m.author_user_id),
        mine: m.author_user_id === uid,
        content: m.content,
        created_at: m.created_at,
      }));
    },
    async load(id, onChat) {
      active();
      // Fetch only the selected job’s RLS-scoped messages alongside access
      // checks. Never expose a row before identity, role and assignment agree.
      const [
        { role, job, names, portraits, people, manager, currency },
        updates,
      ] = await Promise.all([
        context(id),
        client
          .from("work_order_updates")
          .select("id,author_user_id,content,created_at")
          .eq("business_id", bid)
          .eq("work_order_id", id)
          .order("created_at", { ascending: false })
          .order("id")
          .limit(100)
          .throwOnError(),
      ]);
      active();
      authors = { jobId: id, names, portraits };
      const chat = {
        role,
        job,
        canPost: role !== "viewer",
        canAssign: manager,
        currency,
        people: Array.from(people, ([id, name]) => ({ id, name })),
        messages: updates.data.reverse().map((m) => ({
          id: m.id,
          authorId: m.author_user_id,
          portrait: portraits.get(m.author_user_id),
          author: names.get(m.author_user_id) || "Team member",
          mine: m.author_user_id === uid,
          content: m.content,
          created_at: m.created_at,
        })),
      };
      onChat?.({ ...chat, tasks: [], materials: [] });
      const tasks = client
        .from("tasks")
        .select("id,title,status,due_date,assignee_user_id,updated_at")
        .eq("business_id", bid)
        .eq("related_work_order_id", id)
        .order("due_date", { nullsFirst: false })
        .order("id");
      if (role === "worker") tasks.eq("assignee_user_id", uid);
      const [todo, materials] = await Promise.all([
        tasks.throwOnError(),
        client
          .from("job_materials")
          .select(
            (manager
              ? "id,name,qty,unit,unit_cost"
              : "id,name,qty,unit") as string,
          )
          .eq("business_id", bid)
          .eq("work_order_id", id)
          .order("added_at")
          .throwOnError()
          .overrideTypes<RoomData["materials"], { merge: false }>(),
      ]);
      active();
      if (!materials.data) throw Error("LOAD");
      return {
        ...chat,
        tasks: todo.data.map(({ assignee_user_id, ...task }) => ({
          ...task,
          assignee:
            assignee_user_id === uid
              ? "You"
              : assignee_user_id
                ? people.get(assignee_user_id) ||
                  names.get(assignee_user_id) ||
                  "Team member"
                : null,
          canUpdate:
            manager ||
            (role === "worker" &&
              assignee_user_id === uid &&
              ["todo", "in_progress", "in_review", "done"].includes(
                task.status,
              )),
        })),
        materials: materials.data.map((m) => ({
          id: m.id,
          name: m.name,
          qty: Number(m.qty),
          unit: m.unit,
          ...(manager && "unit_cost" in m
            ? { unit_cost: Number(m.unit_cost) }
            : {}),
        })),
      };
    },
    async post(id, text, key) {
      const content = checked(text, 2000);
      const { role, names } = await context(id);
      if (role === "viewer") return denied();
      await append("work_order_updates", {
        id: key,
        business_id: bid,
        work_order_id: id,
        author_user_id: uid,
        content,
        author_name: names.get(uid) || "Team member",
      });
    },
    async createTask(id, text, assignee, due, key) {
      const title = checked(text, 160);
      validDate(due);
      const { manager, people } = await context(id);
      if (!manager || (assignee !== null && !people.has(assignee)))
        return denied();
      await append("tasks", {
        id: key,
        business_id: bid,
        related_work_order_id: id,
        created_by: uid,
        title,
        due_date: due,
        assignee_user_id: assignee,
      });
    },
    async setDone(id, taskId, updatedAt, done) {
      if (business.role === "worker") {
        await dispatch(id, "task", { id: taskId, updated_at: updatedAt, done });
        return;
      }
      const { manager } = await context(id);
      if (!manager) return denied();
      active();
      const { data } = await client
        .from("tasks")
        .update({ status: done ? "done" : "todo" })
        .eq("business_id", bid)
        .eq("related_work_order_id", id)
        .eq("id", taskId)
        .eq("updated_at", updatedAt)
        .in("status", done ? ["todo", "in_progress", "in_review"] : ["done"])
        .select("id")
        .maybeSingle()
        .throwOnError();
      if (!data) throw Error("CONFLICT");
    },
  };
}
