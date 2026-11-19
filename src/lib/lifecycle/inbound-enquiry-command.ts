import type { LifecycleDb } from "./accounts";
import type { NormalizedInboundEnquiryEnvelope } from "./inbound-enquiry-envelope";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OUTCOMES = new Set(["created", "continued", "review_required", "non_sales", "conflict"]);

export interface InboundEnquiryContext {
  businessId: string;
  actorId: string;
  sourceConnectionId: string;
}

export interface ApiKeyInboundEnquiryContext {
  businessId: string;
  actorId: string;
  apiKeyId: string;
}

export class InboundEnquiryAccessError extends Error {
  constructor() { super("Inbound enquiry access denied"); }
}

export interface InboundEnquiryReceipt {
  inboundEventId: string;
  businessId: string;
  sourceConnectionId: string;
  outcome: "created" | "continued" | "review_required" | "non_sales" | "conflict";
  leadId: string | null;
  lifecycleEventId: string | null;
  reviewRequired: boolean;
  replayed: boolean;
}

function validUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function nullableUuid(value: unknown): value is string | null {
  return value === null || validUuid(value);
}

function validateReceipt(data: unknown, context: { businessId: string; sourceConnectionId?: string }): InboundEnquiryReceipt {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Inbound enquiry command failed");
  const row = data as Record<string, unknown>;
  if (!validUuid(row.inbound_event_id)
    || row.business_id !== context.businessId
    || !validUuid(row.source_connection_id)
    || (context.sourceConnectionId !== undefined && row.source_connection_id !== context.sourceConnectionId)
    || typeof row.outcome !== "string" || !OUTCOMES.has(row.outcome)
    || !nullableUuid(row.lead_id)
    || !validUuid(row.lifecycle_event_id)
    || typeof row.review_required !== "boolean"
    || typeof row.replayed !== "boolean") {
    throw new Error("Inbound enquiry command failed");
  }

  const outcome = row.outcome as InboundEnquiryReceipt["outcome"];
  if (outcome === "conflict" && row.replayed) throw new Error("Inbound enquiry command failed");
  if ((outcome === "review_required" || outcome === "conflict") !== row.review_required) {
    throw new Error("Inbound enquiry command failed");
  }
  if ((outcome === "created" || outcome === "continued") && !validUuid(row.lead_id)) {
    throw new Error("Inbound enquiry command failed");
  }
  if ((outcome === "review_required" || outcome === "non_sales" || outcome === "conflict") && row.lead_id !== null) {
    throw new Error("Inbound enquiry command failed");
  }

  return {
    inboundEventId: row.inbound_event_id as string,
    businessId: row.business_id as string,
    sourceConnectionId: row.source_connection_id as string,
    outcome,
    leadId: row.lead_id as string | null,
    lifecycleEventId: row.lifecycle_event_id as string | null,
    reviewRequired: row.review_required as boolean,
    replayed: row.replayed as boolean,
  };
}

/** The wrapper, not the request, resolves the source connection transactionally. */
export async function recordApiKeyInboundEnquiry(
  db: LifecycleDb,
  context: ApiKeyInboundEnquiryContext,
  envelope: NormalizedInboundEnquiryEnvelope,
): Promise<InboundEnquiryReceipt> {
  if (!validUuid(context.businessId) || !validUuid(context.actorId) || !validUuid(context.apiKeyId)) {
    throw new InboundEnquiryAccessError();
  }
  let result: { data: unknown; error: unknown };
  try {
    result = await db.rpc("record_api_key_inbound_enquiry_v1", {
      p_api_key_id: context.apiKeyId,
      p_expected_business_id: context.businessId,
      p_actor_id: context.actorId,
      p_external_event_id: envelope.externalEventId,
      p_event_class: envelope.eventClass,
      p_occurred_at: envelope.occurredAt,
      p_name: envelope.name,
      p_email: envelope.email,
      p_phone: envelope.phone,
      p_subject: envelope.subject,
      p_summary: envelope.summary,
      p_service: envelope.service,
      p_suburb: envelope.suburb,
      p_campaign_source: envelope.campaignSource,
      p_campaign_medium: envelope.campaignMedium,
      p_campaign_name: envelope.campaignName,
      p_explicit_continuation_lead_id: envelope.explicitContinuationLeadId,
    }).single();
  } catch {
    throw new Error("Inbound enquiry command failed");
  }
  if (result.error) {
    if (typeof result.error === "object" && result.error !== null
      && "code" in result.error && result.error.code === "42501") {
      throw new InboundEnquiryAccessError();
    }
    throw new Error("Inbound enquiry command failed");
  }
  return validateReceipt(result.data, { businessId: context.businessId });
}

export async function recordInboundEnquiry(
  db: LifecycleDb,
  context: InboundEnquiryContext,
  envelope: NormalizedInboundEnquiryEnvelope,
): Promise<InboundEnquiryReceipt> {
  if (!validUuid(context.businessId) || !validUuid(context.sourceConnectionId) || !validUuid(context.actorId)) {
    throw new Error("Inbound enquiry context is invalid");
  }
  let result: { data: unknown; error: unknown };
  try {
    result = await db.rpc("record_inbound_enquiry_v1", {
      p_source_connection_id: context.sourceConnectionId,
      p_expected_business_id: context.businessId,
      p_actor_id: context.actorId,
      p_external_event_id: envelope.externalEventId,
      p_event_class: envelope.eventClass,
      p_occurred_at: envelope.occurredAt,
      p_name: envelope.name,
      p_email: envelope.email,
      p_phone: envelope.phone,
      p_subject: envelope.subject,
      p_summary: envelope.summary,
      p_service: envelope.service,
      p_suburb: envelope.suburb,
      p_campaign_source: envelope.campaignSource,
      p_campaign_medium: envelope.campaignMedium,
      p_campaign_name: envelope.campaignName,
      p_explicit_continuation_lead_id: envelope.explicitContinuationLeadId,
    }).single();
  } catch {
    throw new Error("Inbound enquiry command failed");
  }
  if (result.error) throw new Error("Inbound enquiry command failed");
  return validateReceipt(result.data, context);
}
