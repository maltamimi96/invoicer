export const INBOUND_REVIEW_RESOLUTION_UNAVAILABLE = "Inbound review resolution unavailable";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const E164 = /^\+[1-9]\d{7,14}$/;
const INPUT_KEYS = ["reviewId", "operationId", "name", "email", "phone"] as const;
const RECEIPT_KEYS = ["reviewId", "inboundEventId", "leadId", "correctionId", "lifecycleEventId", "replayed"] as const;
const DB_RECEIPT_KEYS = ["review_id", "inbound_event_id", "lead_id", "correction_id", "lifecycle_event_id", "replayed"] as const;

export type InboundCorrectionField = "reviewId" | "operationId" | "name" | "email" | "phone" | "form";

export class InboundReviewCorrectionError extends Error {
  constructor(public readonly field: InboundCorrectionField, message: string) { super(message); }
}

export interface InboundIdentityCorrection {
  reviewId: string;
  operationId: string;
  name: string;
  email: string | null;
  phone: string | null;
}

export interface InboundReviewResolutionReceipt {
  reviewId: string;
  inboundEventId: string;
  leadId: string;
  correctionId: string;
  lifecycleEventId: string;
  replayed: boolean;
}

export interface InboundReviewResolutionDb {
  rpc(name: string, args: Record<string, unknown>): { single(): PromiseLike<{ data: unknown; error: unknown }> };
}

export interface InboundReviewResolutionKeyIdentity {
  businessId: string;
  keyId?: string;
}

function plainRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new InboundReviewCorrectionError("form", "Correction must be an object.");
  }
  return value as Record<string, unknown>;
}

function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  const row = plainRecord(value);
  if (Object.keys(row).length !== keys.length || !keys.every(key => Object.hasOwn(row, key))) {
    throw new InboundReviewCorrectionError("form", "Correction contains unsupported fields.");
  }
  return row;
}

function uuid(value: unknown, field: "reviewId" | "operationId"): string {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new InboundReviewCorrectionError(field, field === "reviewId" ? "Review is invalid." : "Operation is invalid.");
  }
  return value;
}

function bounded(value: unknown, field: "name" | "email" | "phone", max: number): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new InboundReviewCorrectionError(field, `${field} must be text.`);
  const normalized = value.trim();
  if (!normalized) return null;
  if (Array.from(normalized).length > max) throw new InboundReviewCorrectionError(field, `${field} is too long.`);
  return normalized;
}

export function parseInboundIdentityCorrection(value: unknown): InboundIdentityCorrection {
  const input = exact(value, INPUT_KEYS);
  const name = bounded(input.name, "name", 200);
  const emailValue = bounded(input.email, "email", 320);
  const phone = bounded(input.phone, "phone", 32);
  if (!name) throw new InboundReviewCorrectionError("name", "Name is required.");
  const email = emailValue?.toLowerCase() ?? null;
  if (email && !EMAIL.test(email)) throw new InboundReviewCorrectionError("email", "Enter a valid email or clear the field.");
  if (phone && !E164.test(phone)) throw new InboundReviewCorrectionError("phone", "Enter an E.164 phone number or clear the field.");
  if (!email && !phone) throw new InboundReviewCorrectionError("form", "Enter an email or E.164 phone number.");
  return {
    reviewId: uuid(input.reviewId, "reviewId"),
    operationId: uuid(input.operationId, "operationId"),
    name,
    email,
    phone,
  };
}

export function parseInboundReviewResolutionReceipt(value: unknown): InboundReviewResolutionReceipt {
  const row = exact(value, RECEIPT_KEYS);
  if (typeof row.replayed !== "boolean") throw new InboundReviewCorrectionError("form", INBOUND_REVIEW_RESOLUTION_UNAVAILABLE);
  const ids = Object.fromEntries(RECEIPT_KEYS.slice(0, 5).map(key => {
    const valueAtKey = row[key];
    if (typeof valueAtKey !== "string" || !UUID.test(valueAtKey)) {
      throw new InboundReviewCorrectionError("form", INBOUND_REVIEW_RESOLUTION_UNAVAILABLE);
    }
    return [key, valueAtKey];
  })) as unknown as Omit<InboundReviewResolutionReceipt, "replayed">;
  return { ...ids, replayed: row.replayed };
}

function parseDatabaseReceipt(value: unknown): InboundReviewResolutionReceipt {
  const row = exact(value, DB_RECEIPT_KEYS);
  return parseInboundReviewResolutionReceipt({
    reviewId: row.review_id,
    inboundEventId: row.inbound_event_id,
    leadId: row.lead_id,
    correctionId: row.correction_id,
    lifecycleEventId: row.lifecycle_event_id,
    replayed: row.replayed,
  });
}

function contextUuid(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new Error(INBOUND_REVIEW_RESOLUTION_UNAVAILABLE);
  return value;
}

async function invoke(
  db: InboundReviewResolutionDb,
  rpc: string,
  args: Record<string, unknown>,
  expectedReviewId: string,
): Promise<InboundReviewResolutionReceipt> {
  try {
    const { data, error } = await db.rpc(rpc, args).single();
    if (error) throw new Error(INBOUND_REVIEW_RESOLUTION_UNAVAILABLE);
    const receipt = parseDatabaseReceipt(data);
    if (receipt.reviewId !== expectedReviewId) throw new Error(INBOUND_REVIEW_RESOLUTION_UNAVAILABLE);
    return receipt;
  } catch {
    throw new Error(INBOUND_REVIEW_RESOLUTION_UNAVAILABLE);
  }
}

export async function resolveInboundIdentityIncomplete(
  db: InboundReviewResolutionDb,
  businessId: string,
  value: unknown,
): Promise<InboundReviewResolutionReceipt> {
  const input = parseInboundIdentityCorrection(value);
  const expectedBusinessId = contextUuid(businessId);
  return invoke(db, "resolve_inbound_identity_incomplete_v1", {
    p_expected_business_id: expectedBusinessId,
    p_review_id: input.reviewId,
    p_operation_id: input.operationId,
    p_name: input.name,
    p_email: input.email,
    p_phone: input.phone,
  }, input.reviewId);
}

export async function resolveApiKeyInboundIdentityIncomplete(
  getDb: () => InboundReviewResolutionDb,
  identity: InboundReviewResolutionKeyIdentity,
  value: unknown,
): Promise<InboundReviewResolutionReceipt> {
  const input = parseInboundIdentityCorrection(value);
  const keyId = contextUuid(identity.keyId);
  const expectedBusinessId = contextUuid(identity.businessId);
  return invoke(getDb(), "resolve_api_key_inbound_identity_incomplete_v1", {
    p_api_key_id: keyId,
    p_expected_business_id: expectedBusinessId,
    p_review_id: input.reviewId,
    p_operation_id: input.operationId,
    p_name: input.name,
    p_email: input.email,
    p_phone: input.phone,
  }, input.reviewId);
}

