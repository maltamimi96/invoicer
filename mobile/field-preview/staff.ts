export type StaffPerson = { id: string; name: string; portrait?: string };
export type StaffThread = {
  peerId?: string;
  portrait?: string;
  id: string;
  kind: "direct" | "group";
  title: string;
  created_by: string;
  updated_at: string;
  created_at: string;
  latest?: { body: string; created_at: string };
  participants: StaffPerson[];
};
export type StaffMessage = {
  id: string;
  body: string;
  sender_id: string;
  created_at: string;
  reply_to_id: string | null;
};
export type StaffAPI = {
  userId: string;
  canWrite: boolean;
  requestId: () => string;
  list: () => Promise<{ threads: StaffThread[]; people: StaffPerson[] }>;
  open?: (
    id: string,
  ) => Promise<
    [{ threads: StaffThread[]; people: StaffPerson[] }, StaffMessage[]]
  >;
  messages: (id: string) => Promise<StaffMessage[]>;
  start: (
    kind: "direct" | "group",
    participantIds: string[],
    title: string | null,
    key: string,
  ) => Promise<string>;
  send: (
    threadId: string,
    body: string,
    key: string,
    replyTo: string | null,
  ) => Promise<void>;
  revoke: (threadId: string, personId: string) => Promise<void>;
};

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  accountBusinesses,
  chatBusiness,
  publicArtwork,
  type Business,
} from "./access";
function check(error: { code?: string } | null) {
  if (!error) return;
  if (["PGRST205", "PGRST200", "PGRST202", "42P01"].includes(error.code || ""))
    throw Error("UNAVAILABLE");
  if (["42501", "PGRST301"].includes(error.code || "")) throw Error("ACCESS");
  throw Error("REQUEST");
}
export function staffAPI(
  client: SupabaseClient,
  userId: string,
  business: Business,
  isCurrent: () => boolean,
  requestId: () => string,
): StaffAPI {
  const bid = business.id;
  const canWrite = business.role !== "viewer";
  function active() {
    if (!isCurrent()) throw Error("ACCESS");
  }
  async function verify(write = false) {
    active();
    if (write && !canWrite) throw Error("ACCESS");
    const current = (await accountBusinesses(client, userId)).find(
      (b) => b.id === bid,
    );
    if (!current || current.role !== business.role) throw Error("ACCESS");
    active();
  }
  async function visible(id: string) {
    const { data, error } = await client
      .from("staff_conversations")
      .select("id")
      .eq("business_id", bid)
      .eq("id", id)
      .maybeSingle();
    check(error);
    active();
    if (!data) throw Error("ACCESS");
  }
  async function directory(ownerId: string) {
    const [
      { data: chats, error },
      { data: roster },
      { data: participants },
      { data: links },
    ] = await Promise.all([
      client
        .from("staff_conversations")
        .select(
          "id,kind,title,created_by,updated_at,created_at,staff_conversation_messages(body,created_at)",
        )
        .eq("staff_conversation_messages.business_id", bid)
        .order("created_at", {
          referencedTable: "staff_conversation_messages",
          ascending: false,
        })
        .order("id", { referencedTable: "staff_conversation_messages" })
        .limit(1, { referencedTable: "staff_conversation_messages" })
        .eq("business_id", bid)
        .order("updated_at", { ascending: false })
        .limit(100),
      client
        .from("member_profiles")
        .select("user_id,name,avatar_url")
        .eq("business_id", bid)
        .eq("is_active", true)
        .throwOnError(),
      client
        .from("staff_conversation_participants")
        .select("user_id,conversation_id")
        .eq("business_id", bid)
        .is("revoked_at", null)
        .throwOnError(),
      client
        .from("business_members")
        .select("user_id,email,role")
        .eq("business_id", bid)
        .eq("status", "active")
        .throwOnError(),
    ]);
    check(error);
    active();
    if (!chats) throw Error("REQUEST");
    const names = new Map<string, string>();
    names.set(ownerId, "Business owner");
    for (const m of links) if (m.user_id) names.set(m.user_id, m.email);
    for (const p of roster)
      if (p.user_id && p.name) names.set(p.user_id, p.name);
    names.set(userId, "You");
    const portraits = new Map<string, string>();
    for (const p of roster) {
      const uri = publicArtwork(client, p.avatar_url, "logos");
      if (p.user_id && uri) portraits.set(p.user_id, uri);
    }
    const person = (id: string) => ({
      id,
      name: names.get(id) || "Team member",
      ...(portraits.has(id) ? { portrait: portraits.get(id) } : {}),
    });
    const people = [...names.keys()].filter((id) => id !== userId).map(person);
    const threads: StaffThread[] = chats.map((c) => {
      const members = participants
        .filter((p) => p.conversation_id === c.id)
        .map((p) => person(p.user_id));
      const peer = members.find((p) => p.id !== userId);
      return {
        ...(c.kind === "direct" && peer ? { peerId: peer.id } : {}),
        ...(c.kind === "direct" && peer && portraits.has(peer.id)
          ? { portrait: portraits.get(peer.id) }
          : {}),
        id: c.id,
        kind: c.kind,
        created_by: c.created_by,
        created_at: c.created_at,
        updated_at: c.updated_at,
        latest: c.staff_conversation_messages[0],
        participants: members,
        title: c.kind === "group" ? c.title : peer?.name || "Direct chat",
      };
    });
    return { threads, people };
  }
  async function history(id: string) {
    const { data, error } = await client
      .from("staff_conversation_messages")
      .select("id,body,sender_id,created_at,reply_to_id")
      .eq("business_id", bid)
      .eq("conversation_id", id)
      .order("created_at", { ascending: false })
      .order("id")
      .limit(100);
    check(error);
    await visible(id);
    return (data || []).reverse();
  }
  return {
    userId,
    canWrite,
    requestId,
    async list() {
      active();
      const company = await chatBusiness(client, userId, business);
      active();
      return directory(company.user_id);
    },
    async messages(id) {
      // A foreground message need not reload the directory or all businesses.
      active();
      const [, rows] = await Promise.all([
        chatBusiness(client, userId, business),
        history(id),
      ]);
      active();
      return rows;
    },
    async open(id) {
      // One fresh identity/role check per opening. History still rechecks
      // conversation visibility after fetching the participant-scoped rows.
      active();
      // Overlap only the selected conversation's RLS-protected history
      // with verification. Never publish it before both checks complete.
      const result = await Promise.all([
        chatBusiness(client, userId, business).then((company) => {
          active();
          return directory(company.user_id);
        }),
        history(id),
      ]);
      active();
      return result;
    },
    async start(kind, participants, title, key) {
      await verify(true);
      const { data, error } = await client.rpc("staff_create_conversation", {
        p_business_id: bid,
        p_kind: kind,
        p_participant_ids: participants,
        p_title: title,
        p_request_id: key,
      });
      check(error);
      active();
      if (typeof data !== "string" || !data) throw Error("REQUEST");
      return data;
    },
    async send(threadId, body, key, replyTo) {
      await verify(true);
      const { data, error } = await client.rpc("staff_send_message", {
        p_business_id: bid,
        p_conversation_id: threadId,
        p_body: body,
        p_client_message_id: key,
        p_reply_to_id: replyTo,
      });
      check(error);
      active();
      const record = Array.isArray(data) ? data[0] : data;
      if (
        !record ||
        record.client_message_id !== key ||
        record.sender_id !== userId ||
        record.conversation_id !== threadId
      )
        throw Error("REQUEST");
    },
    async revoke(threadId, personId) {
      await verify(true);
      const { error } = await client.rpc("staff_revoke_participant", {
        p_business_id: bid,
        p_conversation_id: threadId,
        p_user_id: personId,
      });
      check(error);
      active();
    },
  };
}
