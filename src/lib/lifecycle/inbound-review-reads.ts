/** Pure shared projection/validation for web, MCP and native. No credentials or caches. */
export const INBOUND_REVIEW_TYPES = ["inbound_identity_incomplete", "inbound_identity_conflict", "inbound_continuation_conflict", "inbound_event_conflict"] as const;
export type InboundReviewType = typeof INBOUND_REVIEW_TYPES[number];
export const REVIEW_UNAVAILABLE = "Review unavailable";
export const INBOUND_REVIEW_WEB_NOTICE = "Owners and admins can resolve incomplete-identity reviews. Conflicts remain read-only.";
export const INBOUND_REVIEW_READ_NOTICE = "This read does not change a review. Use resolve_inbound_identity_incomplete with inbound_reviews:write for incomplete identity; conflicts remain read-only.";
export const REVIEW_ORIGINAL_ONLY = "Only the original submission is available; the changed submission was not retained.";
export interface InboundReviewSummary {
  id: string; reviewType: InboundReviewType; status: "open"; createdAt: string;
  reasonCode: string | null; sourceCategory: string | null; evidenceAvailable: boolean;
}
export interface InboundReviewDetail extends InboundReviewSummary {
  sourceNamespace: string | null;
  original: { name: string | null; email: string | null; phone: string | null; subject: string | null; service: string | null; suburb: string | null } | null;
}
export interface ResolvedInboundReviewDetail extends Omit<InboundReviewDetail, "status"> {
  status: "resolved";
  correction: { name: string; email: string | null; phone: string | null };
  resolution: { leadId: string; correctionId: string; lifecycleEventId: string; resolvedAt: string };
}
export type InboundReviewDetailV2 =
  | (InboundReviewDetail & { correction: null; resolution: null })
  | ResolvedInboundReviewDetail;
export interface InboundReviewPage { items: InboundReviewSummary[]; nextCursor: string | null }
export interface InboundReviewListInput { limit?: number; cursor?: string | null }
export interface InboundReviewDb {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}
export interface InboundReviewKeyIdentity { businessId: string; userId: string; keyId?: string }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const REASONS = new Set(["minimum_identity_incomplete", "identity_candidates_conflict", "matched_account_email_conflict", "matched_account_phone_conflict", "continuation_not_open", "continuation_account_conflict", "continuation_identity_conflict", "semantic_digest_conflict"]);
const SOURCES = new Set(["web", "landing_form", "facebook", "email", "phone", "whatsapp", "referral", "other"]);
const SUMMARY_KEYS = ["id", "reviewType", "status", "createdAt", "reasonCode", "sourceCategory", "evidenceAvailable"];
function fail(): never { throw new Error(REVIEW_UNAVAILABLE); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return fail();
  return value as Record<string, unknown>;
}
function exact(value: unknown, keys: string[]): Record<string, unknown> {
  const row = record(value);
  if (Object.keys(row).length !== keys.length || !keys.every(k => Object.hasOwn(row, k))) fail();
  return row;
}
function uuid(value: unknown): string { if (typeof value !== "string" || !UUID.test(value)) return fail(); return value; }
function stamp(value: unknown): string {
  if (typeof value !== "string" || !STAMP.test(value) || !Number.isFinite(Date.parse(value))
    || new Date(value).toISOString() !== value.slice(0, 23) + "Z") return fail();
  return value; // Preserve all six digits for SQL keyset comparisons.
}
function nullable(value: unknown, max: number): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || Array.from(value).length > max) return fail();
  return value;
}
export function projectInboundReview(value: unknown, detail: false): InboundReviewSummary;
export function projectInboundReview(value: unknown, detail: true): InboundReviewDetail;
export function projectInboundReview(value: unknown, detail: boolean): InboundReviewSummary | InboundReviewDetail {
  const row = exact(value, detail ? [...SUMMARY_KEYS, "sourceNamespace", "original"] : SUMMARY_KEYS);
  if (typeof row.reviewType !== "string" || !INBOUND_REVIEW_TYPES.includes(row.reviewType as InboundReviewType)
    || row.status !== "open" || typeof row.evidenceAvailable !== "boolean"
    || !(row.reasonCode === null || typeof row.reasonCode === "string" && REASONS.has(row.reasonCode))
    || !(row.sourceCategory === null || typeof row.sourceCategory === "string" && SOURCES.has(row.sourceCategory))
    || row.evidenceAvailable !== (row.sourceCategory !== null)) return fail();
  const summary: InboundReviewSummary = {
    id: uuid(row.id), reviewType: row.reviewType as InboundReviewType, status: "open", createdAt: stamp(row.createdAt),
    reasonCode: row.reasonCode as string | null, sourceCategory: row.sourceCategory as string | null, evidenceAvailable: row.evidenceAvailable,
  };
  if (!detail) return summary;
  const sourceNamespace = nullable(row.sourceNamespace, 128);
  if (sourceNamespace !== null && !/^[a-z0-9][a-z0-9:_-]{0,127}$/.test(sourceNamespace)) fail();
  if (summary.evidenceAvailable !== (row.original !== null) || summary.evidenceAvailable !== (sourceNamespace !== null)) fail();
  let original: InboundReviewDetail["original"] = null;
  if (row.original !== null) {
    const o = exact(row.original, ["name", "email", "phone", "subject", "service", "suburb"]);
    original = { name: nullable(o.name, 200), email: nullable(o.email, 320), phone: nullable(o.phone, 32),
      subject: nullable(o.subject, 200), service: nullable(o.service, 160), suburb: nullable(o.suburb, 160) };
  }
  return { ...summary, sourceNamespace, original };
}
export function parseInboundReviewListInput(businessId: string, input: InboundReviewListInput = {}) {
  uuid(businessId);
  const obj = record(input);
  if (Object.keys(obj).some(k => k !== "limit" && k !== "cursor")) fail();
  const limit = input.limit === undefined ? 25 : input.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) fail();
  let cursor: Record<string, unknown> | null = null;
  if (input.cursor !== undefined && input.cursor !== null) {
    if (typeof input.cursor !== "string" || input.cursor.length > 512) fail();
    try { cursor = exact(JSON.parse(input.cursor), ["v", "businessId", "createdAt", "id"]); } catch { fail(); }
    if (cursor.v !== 1 || cursor.businessId !== businessId) fail();
    stamp(cursor.createdAt); uuid(cursor.id);
  }
  return { limit, cursor };
}
async function rows(db: InboundReviewDb, rpc: string, args: Record<string, unknown>): Promise<unknown[]> {
  try {
    const { data, error } = await db.rpc(rpc, args);
    if (error || !Array.isArray(data)) fail();
    return data;
  } catch { return fail(); }
}
function page(data: unknown[], businessId: string, limit: number): InboundReviewPage {
  if (data.length > limit + 1) fail();
  const all = data.map(row => projectInboundReview(row, false));
  for (let n = 1; n < all.length; n++) {
    const a = all[n - 1], b = all[n];
    if (a.createdAt < b.createdAt || a.createdAt === b.createdAt && a.id <= b.id) fail();
  }
  const items = all.slice(0, limit), last = items.at(-1);
  return { items, nextCursor: all.length > limit && last ? JSON.stringify({ v: 1, businessId, createdAt: last.createdAt, id: last.id }) : null };
}
function detail(data: unknown[], id: string): InboundReviewDetail {
  if (data.length !== 1) return fail();
  const result = projectInboundReview(data[0], true);
  if (result.id !== id) fail();
  return result;
}
const DETAIL_V2_KEYS = [...SUMMARY_KEYS, "sourceNamespace", "original", "correction", "resolution"];
export function projectInboundReviewDetailV2(value: unknown): InboundReviewDetailV2 {
  const row = exact(value, DETAIL_V2_KEYS);
  if (row.status !== "open" && row.status !== "resolved") fail();
  const openShape = {
    id: row.id, reviewType: row.reviewType, status: "open", createdAt: row.createdAt,
    reasonCode: row.reasonCode, sourceCategory: row.sourceCategory, evidenceAvailable: row.evidenceAvailable,
    sourceNamespace: row.sourceNamespace, original: row.original,
  };
  const projected = projectInboundReview(openShape, true);
  if (row.status === "open") {
    if (row.correction !== null || row.resolution !== null) fail();
    return { ...projected, correction: null, resolution: null };
  }
  if (projected.reviewType !== "inbound_identity_incomplete" || row.correction === null || row.resolution === null) fail();
  const correctionRow = exact(row.correction, ["name", "email", "phone"]);
  const name = nullable(correctionRow.name, 200);
  const email = nullable(correctionRow.email, 320);
  const phone = nullable(correctionRow.phone, 32);
  if (!name?.trim() || email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || phone !== null && !/^\+[1-9]\d{7,14}$/.test(phone) || !email && !phone) fail();
  const resolutionRow = exact(row.resolution, ["leadId", "correctionId", "lifecycleEventId", "resolvedAt"]);
  return {
    ...projected,
    status: "resolved",
    correction: { name, email, phone },
    resolution: {
      leadId: uuid(resolutionRow.leadId),
      correctionId: uuid(resolutionRow.correctionId),
      lifecycleEventId: uuid(resolutionRow.lifecycleEventId),
      resolvedAt: stamp(resolutionRow.resolvedAt),
    },
  };
}
function detailV2(data: unknown[], id: string): InboundReviewDetailV2 {
  if (data.length !== 1) return fail();
  const result = projectInboundReviewDetailV2(data[0]);
  if (result.id !== id) fail();
  return result;
}
export async function listInboundReviews(db: InboundReviewDb, businessId: string, input: InboundReviewListInput = {}): Promise<InboundReviewPage> {
  const { limit, cursor } = parseInboundReviewListInput(businessId, input);
  return page(await rows(db, "read_inbound_reviews_v1", { p_business_id: businessId, p_review_id: null, p_limit: limit, p_cursor: cursor }), businessId, limit);
}
export async function getInboundReview(db: InboundReviewDb, businessId: string, id: string): Promise<InboundReviewDetail> {
  uuid(businessId); uuid(id);
  return detail(await rows(db, "read_inbound_reviews_v1", { p_business_id: businessId, p_review_id: id, p_limit: 1, p_cursor: null }), id);
}
export async function getInboundReviewDetailV2(db: InboundReviewDb, businessId: string, id: string): Promise<InboundReviewDetailV2> {
  uuid(businessId); uuid(id);
  return detailV2(await rows(db, "read_inbound_review_detail_v2", { p_business_id: businessId, p_review_id: id }), id);
}
function keyArgs(identity: InboundReviewKeyIdentity) {
  return { p_api_key_id: uuid(identity.keyId), p_business_id: uuid(identity.businessId), p_actor_id: uuid(identity.userId) };
}
export async function listApiKeyInboundReviews(getDb: () => InboundReviewDb, identity: InboundReviewKeyIdentity, input: InboundReviewListInput = {}) {
  const args = keyArgs(identity), { limit, cursor } = parseInboundReviewListInput(identity.businessId, input);
  return page(await rows(getDb(), "read_api_key_inbound_reviews_v1", { ...args, p_review_id: null, p_limit: limit, p_cursor: cursor }), identity.businessId, limit);
}
export async function getApiKeyInboundReview(getDb: () => InboundReviewDb, identity: InboundReviewKeyIdentity, id: string) {
  const args = keyArgs(identity); uuid(id);
  return detail(await rows(getDb(), "read_api_key_inbound_reviews_v1", { ...args, p_review_id: id, p_limit: 1, p_cursor: null }), id);
}
export async function getApiKeyInboundReviewDetailV2(getDb: () => InboundReviewDb, identity: InboundReviewKeyIdentity, id: string) {
  const args = keyArgs(identity); uuid(id);
  return detailV2(await rows(getDb(), "read_api_key_inbound_review_detail_v2", { ...args, p_review_id: id }), id);
}
