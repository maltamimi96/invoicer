import { resolveBusinessRole } from "@/lib/authz/business-action-server";

export type LeadWebhookManagementDb = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{
    data: unknown;
    error: { message?: string } | null;
  }>;
};

export type LeadWebhookDeliverySummary = {
  delivery_id: string;
  event_id: string;
  destination_id: string;
  destination_label: string;
  event_name: "lead.created" | "lead.updated";
  lifecycle_event_type: string;
  status: string;
  attempt_count: number;
  max_attempts: number;
  manual_retry_count: number;
  last_status_code: number | null;
  last_error_code: string | null;
  available_at: string;
  created_at: string;
  delivered_at: string | null;
  dead_lettered_at: string | null;
  canceled_at: string | null;
};

async function assertOwnerAdmin(
  db: LeadWebhookManagementDb,
  userId: string,
  businessId: string,
): Promise<void> {
  const role = await resolveBusinessRole(db, userId, businessId);
  if (role !== "owner" && role !== "admin") throw new Error("Forbidden");
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Lead webhook delivery response is invalid");
  }
  return value as Record<string, unknown>;
}

function projectSummary(value: unknown): LeadWebhookDeliverySummary {
  const row = record(value);
  const requiredStrings = [
    "delivery_id", "event_id", "destination_id", "destination_label", "event_name",
    "lifecycle_event_type", "status", "available_at", "created_at",
  ] as const;
  if (requiredStrings.some((key) => typeof row[key] !== "string")
    || !["lead.created", "lead.updated"].includes(String(row.event_name))
    || !["attempt_count", "max_attempts", "manual_retry_count"].every((key) => Number.isInteger(row[key]))
    || !["last_status_code"].every((key) => row[key] === null || Number.isInteger(row[key]))
    || !["last_error_code", "delivered_at", "dead_lettered_at", "canceled_at"]
      .every((key) => row[key] === null || typeof row[key] === "string")) {
    throw new Error("Lead webhook delivery response is invalid");
  }
  return {
    delivery_id: String(row.delivery_id), event_id: String(row.event_id),
    destination_id: String(row.destination_id), destination_label: String(row.destination_label),
    event_name: row.event_name as "lead.created" | "lead.updated",
    lifecycle_event_type: String(row.lifecycle_event_type), status: String(row.status),
    attempt_count: Number(row.attempt_count), max_attempts: Number(row.max_attempts),
    manual_retry_count: Number(row.manual_retry_count),
    last_status_code: row.last_status_code as number | null,
    last_error_code: row.last_error_code as string | null,
    available_at: String(row.available_at), created_at: String(row.created_at),
    delivered_at: row.delivered_at as string | null,
    dead_lettered_at: row.dead_lettered_at as string | null,
    canceled_at: row.canceled_at as string | null,
  };
}

function rows(value: unknown): LeadWebhookDeliverySummary[] {
  if (!Array.isArray(value)) throw new Error("Lead webhook delivery response is invalid");
  return value.map(projectSummary);
}

export async function readLeadWebhookDeliveries(
  db: LeadWebhookManagementDb,
  userId: string,
  businessId: string,
  destinationId: string | null = null,
  limit = 25,
): Promise<LeadWebhookDeliverySummary[]> {
  await assertOwnerAdmin(db, userId, businessId);
  const { data, error } = await db.rpc("read_lead_webhook_deliveries_v1", {
    p_expected_business_id: businessId,
    p_actor_id: userId,
    p_destination_id: destinationId,
    p_limit: limit,
    p_before_created_at: null,
    p_before_id: null,
  });
  if (error) throw new Error("Lead webhook delivery history is unavailable");
  return rows(data);
}

export async function retryLeadWebhookDelivery(
  db: LeadWebhookManagementDb,
  userId: string,
  businessId: string,
  deliveryId: string,
  operationId: string,
): Promise<{ delivery_id: string; status: string; manual_retry_count: number; audit_event_id: string; replayed: boolean }> {
  await assertOwnerAdmin(db, userId, businessId);
  const { data, error } = await db.rpc("retry_lead_webhook_delivery_v1", {
    p_expected_business_id: businessId,
    p_delivery_id: deliveryId,
    p_actor_id: userId,
    p_operation_id: operationId,
  });
  if (error) throw new Error("Lead webhook retry is unavailable");
  const row = record(Array.isArray(data) ? data[0] : data);
  if (typeof row.delivery_id !== "string" || typeof row.status !== "string"
    || !Number.isInteger(row.manual_retry_count) || typeof row.audit_event_id !== "string"
    || typeof row.replayed !== "boolean") throw new Error("Lead webhook retry is unavailable");
  return {
    delivery_id: row.delivery_id,
    status: row.status,
    manual_retry_count: Number(row.manual_retry_count),
    audit_event_id: row.audit_event_id,
    replayed: row.replayed,
  };
}
