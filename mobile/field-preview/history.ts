import type { SupabaseClient } from "@supabase/supabase-js";
import type { Message, Target } from "./messaging";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validId(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}
function validTime(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match =
    /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(
      value,
    );
  if (!match || !Number.isFinite(Date.parse(value))) return false;
  const year = Number(match[1]),
    month = Number(match[2]),
    day = Number(match[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return (
    day <=
    [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  );
}
/** The caller must recheck its active session and fetch authorized message
 * details before exposing this page. This helper only fetches scoped rows. */
export async function messagePage(
  client: SupabaseClient,
  uid: string,
  bid: string,
  t: Target,
  cursor: { id: string; created_at: string },
  direction: "older" | "newer",
): Promise<Message[]> {
  if (
    !validId(uid) ||
    !validId(bid) ||
    !t ||
    !validId(t.id) ||
    !["job", "staff"].includes(t.kind) ||
    !cursor ||
    !validId(cursor.id) ||
    !validTime(cursor.created_at) ||
    !["older", "newer"].includes(direction)
  )
    throw Error("INVALID");
  const older = direction === "older",
    job = t.kind === "job";
  // Existing history is fetched created_at DESC, id ASC and displayed reversed.
  // Preserve PostgreSQL microseconds: converting this cursor through Date would
  // round it to milliseconds, causing skipped or repeated messages.
  const time = cursor.created_at,
    id = cursor.id;
  const { data, error } = await client
    .from(job ? "work_order_updates" : "staff_conversation_messages")
    .select(
      job
        ? "id,author_user_id,author_name,content,created_at"
        : "id,body,sender_id,created_at,reply_to_id",
    )
    .eq("business_id", bid)
    .eq(job ? "work_order_id" : "conversation_id", t.id)
    .or(
      `created_at.${older ? "lt" : "gt"}.${time},and(created_at.eq.${time},id.${older ? "gt" : "lt"}.${id})`,
    )
    .order("created_at", { ascending: !older })
    .order("id", { ascending: older })
    .limit(100);
  if (error) {
    if (["42501", "PGRST301"].includes(error.code)) throw Error("ACCESS");
    if (["42P01", "PGRST200", "PGRST202", "PGRST205"].includes(error.code))
      throw Error("UNAVAILABLE");
    throw Error("REQUEST");
  }
  if (!Array.isArray(data) || data.length > 100) throw Error("REQUEST");
  const rows = older ? [...data].reverse() : data;
  return rows.map((value): Message => {
    const row: Record<string, unknown> = value;
    const reply = job ? null : row.reply_to_id;
    const authorId = job ? row.author_user_id : row.sender_id;
    const content = job ? row.content : row.body;
    if (
      !validId(row.id) ||
      !validTime(row.created_at) ||
      typeof content !== "string" ||
      (authorId != null && !validId(authorId)) ||
      (reply != null && !validId(reply))
    )
      throw Error("REQUEST");
    return {
      id: row.id,
      authorId: authorId || undefined,
      author:
        job && typeof row.author_name === "string" && row.author_name.trim()
          ? row.author_name
          : "Team member",
      mine: authorId === uid,
      content,
      created_at: row.created_at,
      ...(!job ? { reply_id: reply ?? null } : {}),
    };
  });
}
