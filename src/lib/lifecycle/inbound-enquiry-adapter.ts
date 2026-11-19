import type { LifecycleDb } from "./accounts";
import {
  InboundEnquiryAccessError,
  recordApiKeyInboundEnquiry,
  type ApiKeyInboundEnquiryContext,
} from "./inbound-enquiry-command";
import { InboundEnquiryEnvelopeError, parseInboundEnquiryEnvelope } from "./inbound-enquiry-envelope";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FIELDS = new Set([
  "externalEventId", "eventClass", "occurredAt", "name", "email", "phone",
  "subject", "summary", "service", "suburb", "campaignSource", "campaignMedium",
  "campaignName", "explicitContinuationLeadId",
]);

export interface InboundApiKeyAuth {
  businessId: string;
  userId: string;
  keyId?: string;
}

export function inboundApiKeyContext(auth: InboundApiKeyAuth): ApiKeyInboundEnquiryContext {
  if (![auth.businessId, auth.userId, auth.keyId].every(value => typeof value === "string" && UUID.test(value))) {
    throw new InboundEnquiryAccessError();
  }
  return { businessId: auth.businessId, actorId: auth.userId, apiKeyId: auth.keyId! };
}

/** New external surface only: bounded, known, primitive fields; no nested/raw metadata. */
export function parseApiKeyInboundEnvelope(input: unknown) {
  const invalid = () => new InboundEnquiryEnvelopeError("Invalid inbound enquiry envelope");
  if (!input || typeof input !== "object" || Array.isArray(input)) throw invalid();
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) throw invalid();
  const keys = Reflect.ownKeys(input);
  if (keys.length > FIELDS.size) throw invalid();
  for (const key of keys) {
    if (typeof key !== "string" || !FIELDS.has(key)) throw invalid();
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor || !("value" in descriptor)) throw invalid();
    const value = descriptor.value;
    if (value !== null && value !== undefined && typeof value !== "string") throw invalid();
    if (typeof value === "string" && value.length > 1_000) throw invalid();
  }
  return parseInboundEnquiryEnvelope(input);
}

export async function submitApiKeyInboundEnquiry(
  auth: InboundApiKeyAuth,
  input: unknown,
  createDb: () => LifecycleDb,
) {
  const context = inboundApiKeyContext(auth);
  const envelope = parseApiKeyInboundEnvelope(input);
  return recordApiKeyInboundEnquiry(createDb(), context, envelope);
}
