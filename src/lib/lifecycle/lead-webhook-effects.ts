import { createHmac } from "node:crypto";

import {
  postWebhookToValidatedDestination,
  WebhookDestinationError,
} from "@/lib/webhook-destination";
import {
  LEAD_WEBHOOK_CLAIM_LIMIT,
  LEAD_WEBHOOK_LEASE_SECONDS,
} from "./lead-webhook-worker-policy";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENT_TYPES = new Set([
  "inbound_lead_created",
  "inbound_identity_incomplete_resolved",
  "inbound_lead_continued",
]);
const EVENT_NAMES = new Set(["lead.created", "lead.updated"]);
const MINIMUM_SEND_LEASE_BUDGET_MS = 15_000;

export type LeadWebhookDb = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{
    data: unknown;
    error: { message?: string } | null;
  }>;
};

export type LeadWebhookClaim = {
  delivery_id: string;
  event_id: string;
  business_id: string;
  destination_id: string;
  event_name: "lead.created" | "lead.updated";
  occurred_at: string;
  payload: Record<string, unknown>;
  destination_url: string;
  signing_secret: string | null;
  configuration_version: string;
  claim_token: string;
  attempt_count: number;
  lease_expires_at: string;
};

export type LeadWebhookWaveResult = {
  claimed: number;
  delivered: number;
  retried: number;
  deadLettered: number;
  canceled: number;
};

export type LeadWebhookTransport = (
  url: string,
  body: string,
  headers: Record<string, string>,
) => Promise<number>;

type FailureCode =
  | "network_error"
  | "timeout"
  | "http_retryable"
  | "http_terminal"
  | "destination_policy_rejected"
  | "redirect_refused";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, expected: string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === expected.length
    && actual.every((key, index) => key === [...expected].sort()[index]);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function isInstant(value: unknown): value is string {
  return typeof value === "string"
    && /(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && Number.isFinite(Date.parse(value));
}

function validatePayload(claim: Omit<LeadWebhookClaim, "payload"> & { payload: unknown }): Record<string, unknown> {
  const payload = claim.payload;
  if (!isRecord(payload) || !hasExactKeys(payload, [
    "schema_version", "event_id", "event_name", "lifecycle_event_type", "business_id",
    "lead_id", "occurred_at", "lead", "source",
  ])) throw new Error("Lead webhook claim payload is invalid");

  const lead = payload.lead;
  const source = payload.source;
  if (!isRecord(lead) || !hasExactKeys(lead, ["status"])
    || typeof lead.status !== "string" || !lead.status || lead.status.length > 64
    || !isRecord(source) || !hasExactKeys(source, [
      "source_connection_id", "inbound_event_id", "review_id", "correction_id", "decision",
    ])) throw new Error("Lead webhook claim payload is invalid");

  const lifecycleType = payload.lifecycle_event_type;
  const expectedName = lifecycleType === "inbound_lead_continued" ? "lead.updated" : "lead.created";
  const expectedDecision = lifecycleType === "inbound_lead_created" ? "created"
    : lifecycleType === "inbound_lead_continued" ? "continued"
      : lifecycleType === "inbound_identity_incomplete_resolved" ? "resolved_to_new_lead" : null;
  const resolved = lifecycleType === "inbound_identity_incomplete_resolved";
  if (payload.schema_version !== 1
    || !EVENT_TYPES.has(String(lifecycleType))
    || payload.event_id !== claim.event_id
    || payload.business_id !== claim.business_id
    || payload.event_name !== claim.event_name
    || claim.event_name !== expectedName
    || !isUuid(payload.lead_id)
    || !isInstant(payload.occurred_at)
    || Date.parse(payload.occurred_at) !== Date.parse(claim.occurred_at)
    || !isUuid(source.source_connection_id)
    || !isUuid(source.inbound_event_id)
    || source.decision !== expectedDecision
    || (resolved ? !isUuid(source.review_id) || !isUuid(source.correction_id)
      : source.review_id !== null || source.correction_id !== null)) {
    throw new Error("Lead webhook claim payload is invalid");
  }

  if (Buffer.byteLength(JSON.stringify(payload), "utf8") > 4_096) {
    throw new Error("Lead webhook claim payload is too large");
  }
  return payload;
}

export function validateLeadWebhookClaim(value: unknown): LeadWebhookClaim {
  if (!isRecord(value) || !hasExactKeys(value, [
    "delivery_id", "event_id", "business_id", "destination_id", "event_name", "occurred_at",
    "payload", "destination_url", "signing_secret", "configuration_version", "claim_token",
    "attempt_count", "lease_expires_at",
  ])) throw new Error("Lead webhook claim is invalid");
  if (!isUuid(value.delivery_id) || !isUuid(value.event_id) || !isUuid(value.business_id)
    || !isUuid(value.destination_id) || !EVENT_NAMES.has(String(value.event_name))
    || !isInstant(value.occurred_at) || typeof value.destination_url !== "string"
    || !value.destination_url || (value.signing_secret !== null && typeof value.signing_secret !== "string")
    || !isUuid(value.configuration_version) || !isUuid(value.claim_token)
    || !Number.isInteger(value.attempt_count) || Number(value.attempt_count) < 1
    || Number(value.attempt_count) > 8 || !isInstant(value.lease_expires_at)) {
    throw new Error("Lead webhook claim is invalid");
  }
  const claim = value as LeadWebhookClaim;
  validatePayload(claim);
  return claim;
}

function headersFor(claim: LeadWebhookClaim, body: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Idempotency-Key": claim.delivery_id,
    "X-Kirei-Delivery-Id": claim.delivery_id,
    "X-Kirei-Event-Id": claim.event_id,
    "X-Webhook-Event": claim.event_name,
    "User-Agent": "Kirei-Webhook/1.0",
  };
  if (claim.signing_secret) {
    headers["X-Webhook-Signature"] = `sha256=${createHmac("sha256", claim.signing_secret).update(body).digest("hex")}`;
  }
  return headers;
}

function classifyFailure(cause: unknown, statusCode: number | null): { code: FailureCode; statusCode: number | null } {
  if (statusCode != null) {
    if (!Number.isInteger(statusCode) || statusCode < 100 || statusCode > 599) {
      return { code: "network_error", statusCode: null };
    }
    if (statusCode >= 300 && statusCode < 400) return { code: "redirect_refused", statusCode: null };
    if (statusCode === 408 || statusCode === 425 || statusCode === 429 || statusCode >= 500) {
      return { code: "http_retryable", statusCode };
    }
    if (statusCode >= 400 && statusCode < 500) return { code: "http_terminal", statusCode };
    return { code: "network_error", statusCode: null };
  }
  if (cause instanceof WebhookDestinationError) return { code: "destination_policy_rejected", statusCode: null };
  if (cause instanceof Error && cause.message === "Webhook redirect refused") {
    return { code: "redirect_refused", statusCode: null };
  }
  if (cause instanceof Error && cause.name === "TimeoutError") return { code: "timeout", statusCode: null };
  return { code: "network_error", statusCode: null };
}

function firstRow(value: unknown): Record<string, unknown> | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  return isRecord(candidate) ? candidate : null;
}

async function complete(db: LeadWebhookDb, workerId: string, claim: LeadWebhookClaim): Promise<void> {
  const { data, error } = await db.rpc("complete_lead_webhook_delivery_v1", {
    p_expected_business_id: claim.business_id,
    p_delivery_id: claim.delivery_id,
    p_worker_id: workerId,
    p_claim_token: claim.claim_token,
  });
  if (error || data !== true) throw new Error("Lead webhook lease was lost before completion");
}

async function fail(
  db: LeadWebhookDb,
  workerId: string,
  claim: LeadWebhookClaim,
  failure: { code: FailureCode; statusCode: number | null },
): Promise<"retry" | "dead_letter" | "canceled"> {
  const { data, error } = await db.rpc("fail_lead_webhook_delivery_v1", {
    p_expected_business_id: claim.business_id,
    p_delivery_id: claim.delivery_id,
    p_worker_id: workerId,
    p_claim_token: claim.claim_token,
    p_error_code: failure.code,
    p_status_code: failure.statusCode,
    p_retry_after_seconds: null,
  });
  const row = firstRow(data);
  if (error || !row || !["retry", "dead_letter", "canceled"].includes(String(row.status))) {
    throw new Error("Lead webhook lease was lost before failure was recorded");
  }
  return row.status as "retry" | "dead_letter" | "canceled";
}

const defaultTransport: LeadWebhookTransport = (url, body, headers) =>
  postWebhookToValidatedDestination(url, body, headers);

export async function processLeadWebhookDeliveryWave(
  db: LeadWebhookDb,
  workerId: string,
  transport: LeadWebhookTransport = defaultTransport,
): Promise<LeadWebhookWaveResult> {
  if (!workerId.trim()) throw new Error("Lead webhook worker ID is required");
  const { data, error } = await db.rpc("claim_lead_webhook_deliveries_v1", {
    p_worker_id: workerId,
    p_limit: LEAD_WEBHOOK_CLAIM_LIMIT,
    p_lease_seconds: LEAD_WEBHOOK_LEASE_SECONDS,
  });
  if (error) throw new Error("Could not claim Lead webhook deliveries");
  if (!Array.isArray(data) || data.length > LEAD_WEBHOOK_CLAIM_LIMIT) {
    throw new Error("Lead webhook claim result is invalid");
  }

  // Validate the complete wave before authorising any external request.
  const claims = data.map(validateLeadWebhookClaim);
  const now = Date.now();
  if (claims.some((claim) => Date.parse(claim.lease_expires_at) - now <= MINIMUM_SEND_LEASE_BUDGET_MS)) {
    throw new Error("Lead webhook claim has insufficient lease budget");
  }
  const result: LeadWebhookWaveResult = {
    claimed: claims.length, delivered: 0, retried: 0, deadLettered: 0, canceled: 0,
  };
  const settled = await Promise.allSettled(claims.map(async (claim) => {
    const body = JSON.stringify(claim.payload);
    let statusCode: number | null = null;
    try {
      statusCode = await transport(claim.destination_url, body, headersFor(claim, body));
    } catch (cause) {
      return await fail(db, workerId, claim, classifyFailure(cause, statusCode));
    }
    if (Number.isInteger(statusCode) && statusCode >= 200 && statusCode < 300) {
      await complete(db, workerId, claim);
      return "delivered" as const;
    }
    return await fail(db, workerId, claim, classifyFailure(null, statusCode));
  }));

  const fatal = settled.find((item): item is PromiseRejectedResult => item.status === "rejected");
  for (const item of settled) {
    if (item.status !== "fulfilled") continue;
    if (item.value === "delivered") result.delivered++;
    else if (item.value === "retry") result.retried++;
    else if (item.value === "dead_letter") result.deadLettered++;
    else result.canceled++;
  }
  if (fatal) throw new Error("Lead webhook wave could not be safely recorded");
  return result;
}

