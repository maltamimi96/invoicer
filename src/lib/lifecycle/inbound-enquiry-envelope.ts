export type InboundEventClass = "sales" | "non_sales";
export type InboundIdentityState = "eligible" | "incomplete" | "invalid" | "not_required";

const MAX_BODY_BYTES = 32 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const E164 = /^\+[1-9]\d{7,14}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FORBIDDEN_KEYS = new Set([
  "businessId", "business_id", "actorId", "actor_id", "sourceConnectionId",
  "source_connection_id", "channel", "digest", "eventDigest", "event_digest",
]);
const LIMITS: Record<string, number> = {
  externalEventId: 500,
  name: 200,
  email: 320,
  phone: 32,
  subject: 200,
  summary: 1_000,
  service: 160,
  suburb: 160,
  campaignSource: 100,
  campaignMedium: 100,
  campaignName: 160,
};

export class InboundEnquiryEnvelopeError extends Error {}

export interface NormalizedInboundEnquiryEnvelope {
  externalEventId: string;
  eventClass: InboundEventClass;
  occurredAt: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  subject: string | null;
  summary: string | null;
  service: string | null;
  suburb: string | null;
  campaignSource: string | null;
  campaignMedium: string | null;
  campaignName: string | null;
  explicitContinuationLeadId: string | null;
  identityState: InboundIdentityState;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasForbiddenKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasForbiddenKey);
  if (!isRecord(value)) return false;
  return Object.entries(value).some(([key, nested]) => FORBIDDEN_KEYS.has(key) || hasForbiddenKey(nested));
}

function optionalString(source: Record<string, unknown>, field: string): string | null {
  const value = source[field];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new InboundEnquiryEnvelopeError(`${field} must be a string or null`);
  if (value.length > LIMITS[field]) throw new InboundEnquiryEnvelopeError(`${field} is too long`);
  return value.trim() || null;
}

export function parseInboundEnquiryEnvelope(input: unknown): NormalizedInboundEnquiryEnvelope {
  if (!isRecord(input)) throw new InboundEnquiryEnvelopeError("Envelope must be a JSON object");
  let encodedLength: number;
  try {
    encodedLength = new TextEncoder().encode(JSON.stringify(input)).byteLength;
  } catch {
    throw new InboundEnquiryEnvelopeError("Envelope must be valid JSON data");
  }
  if (encodedLength > MAX_BODY_BYTES) throw new InboundEnquiryEnvelopeError("Envelope is too large");
  if (hasForbiddenKey(input)) throw new InboundEnquiryEnvelopeError("Envelope contains trusted context fields");

  const externalEventId = optionalString(input, "externalEventId");
  if (!externalEventId) throw new InboundEnquiryEnvelopeError("externalEventId is required");
  if (input.eventClass !== "sales" && input.eventClass !== "non_sales") {
    throw new InboundEnquiryEnvelopeError("eventClass must be sales or non_sales");
  }

  const occurredAtValue = input.occurredAt;
  let occurredAt: string | null = null;
  if (occurredAtValue !== undefined && occurredAtValue !== null && occurredAtValue !== "") {
    if (typeof occurredAtValue !== "string" || !occurredAtValue.includes("T")
      || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(occurredAtValue)) {
      throw new InboundEnquiryEnvelopeError("occurredAt must be an ISO timestamp or null");
    }
    const timestamp = Date.parse(occurredAtValue);
    if (!Number.isFinite(timestamp)) throw new InboundEnquiryEnvelopeError("occurredAt must be an ISO timestamp or null");
    occurredAt = new Date(timestamp).toISOString();
  }

  const continuation = optionalString(input, "explicitContinuationLeadId");
  if (continuation && !UUID.test(continuation)) {
    throw new InboundEnquiryEnvelopeError("explicitContinuationLeadId must be a UUID or null");
  }

  const name = optionalString(input, "name");
  const emailValue = optionalString(input, "email");
  const phone = optionalString(input, "phone");
  const email = emailValue?.toLowerCase() ?? null;
  const validEmail = email !== null && EMAIL.test(email);
  const validPhone = phone !== null && E164.test(phone);
  const invalidSuppliedIdentity = (email !== null && !validEmail) || (phone !== null && !validPhone);
  const identityState: InboundIdentityState = input.eventClass === "non_sales"
    ? "not_required"
    : name && (validEmail || validPhone) ? "eligible" : invalidSuppliedIdentity ? "invalid" : "incomplete";

  return {
    externalEventId,
    eventClass: input.eventClass,
    occurredAt,
    name,
    email,
    phone,
    subject: optionalString(input, "subject"),
    summary: optionalString(input, "summary"),
    service: optionalString(input, "service"),
    suburb: optionalString(input, "suburb"),
    campaignSource: optionalString(input, "campaignSource"),
    campaignMedium: optionalString(input, "campaignMedium"),
    campaignName: optionalString(input, "campaignName"),
    explicitContinuationLeadId: continuation,
    identityState,
  };
}
