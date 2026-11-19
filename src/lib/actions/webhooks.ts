"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getActiveBizId } from "@/lib/active-business";
import { canManageSettings, type Role } from "@/lib/permissions";
import { resolveWebhookDestination } from "@/lib/webhook-destination";
import {
  readLeadWebhookDeliveries,
  retryLeadWebhookDelivery,
  type LeadWebhookDeliverySummary,
  type LeadWebhookManagementDb,
} from "@/lib/lifecycle/lead-webhook-management";
import type { BusinessWebhook, WebhookEvent, WebhookDelivery } from "@/types/database";

import { getUser } from "@/lib/auth";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tbl = (sb: any, name: string) => sb.from(name);

async function getCallerContext() {
  const supabase = await createClient();
  const user = await getUser();

  const businessId = await getActiveBizId(supabase, user.id);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: biz } = await (supabase as any).from("businesses").select("user_id").eq("id", businessId).single();
  let role: Role = "owner";
  if (biz?.user_id !== user.id) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: member } = await (supabase as any)
      .from("business_members")
      .select("role")
      .eq("business_id", businessId)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();
    role = (member?.role ?? "viewer") as Role;
  }

  if (!canManageSettings(role)) throw new Error("Forbidden");
  return { user, businessId };
}

export async function listWebhooks(): Promise<BusinessWebhook[]> {
  const { businessId } = await getCallerContext();
  const sb = createAdminClient();
  const { data, error } = await tbl(sb, "business_webhooks")
    .select("*")
    .eq("business_id", businessId)
    .order("created_at", { ascending: false });
  if (error) throw new Error("Failed to list webhooks");
  return (data ?? []).filter((row: BusinessWebhook & { deleted_at?: string | null }) => !row.deleted_at) as BusinessWebhook[];
}

export async function createWebhook(input: {
  url: string;
  label: string;
  events: WebhookEvent[];
  secret?: string;
}): Promise<BusinessWebhook> {
  const { businessId } = await getCallerContext();

  if (!input.url || !input.label) throw new Error("URL and label are required");
  if (!input.events.length) throw new Error("Select at least one event");

  const destination = await resolveWebhookDestination(input.url);

  const sb = createAdminClient();
  const { data, error } = await tbl(sb, "business_webhooks")
    .insert({
      business_id: businessId,
      url: destination.url.toString(),
      label: input.label,
      events: input.events,
      secret: input.secret || null,
      enabled: true,
    })
    .select("*")
    .single();

  if (error) throw new Error("Failed to create webhook");
  revalidatePath("/settings");
  return data as BusinessWebhook;
}

export async function updateWebhookEnabled(id: string, enabled: boolean): Promise<void> {
  const { businessId } = await getCallerContext();
  const sb = createAdminClient();
  if (enabled) {
    const { data: existing, error: readError } = await tbl(sb, "business_webhooks")
      .select("url").eq("id", id).eq("business_id", businessId).single();
    if (readError || !existing?.url) throw new Error("Webhook not found");
    await resolveWebhookDestination(existing.url);
  }
  const { error } = await tbl(sb, "business_webhooks")
    .update({ enabled, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("business_id", businessId);
  if (error) throw new Error("Failed to update webhook");
  revalidatePath("/settings");
}

export async function deleteWebhook(id: string): Promise<void> {
  const { user, businessId } = await getCallerContext();
  const sb = createAdminClient();
  const api = sb as unknown as LeadWebhookManagementDb;
  const { data, error } = await api.rpc("delete_business_webhook_v1", {
    p_expected_business_id: businessId,
    p_webhook_id: id,
    p_actor_id: user.id,
  });
  if (error || data !== true) throw new Error("Failed to delete webhook safely");
  revalidatePath("/settings");
}

export async function listLeadWebhookDeliveries(
  destinationId?: string,
): Promise<LeadWebhookDeliverySummary[]> {
  const { user, businessId } = await getCallerContext();
  return readLeadWebhookDeliveries(
    createAdminClient() as unknown as LeadWebhookManagementDb,
    user.id, businessId, destinationId ?? null, 25,
  );
}

export async function retryFailedLeadWebhookDelivery(
  deliveryId: string,
  operationId: string,
): Promise<void> {
  const { user, businessId } = await getCallerContext();
  await retryLeadWebhookDelivery(
    createAdminClient() as unknown as LeadWebhookManagementDb,
    user.id, businessId, deliveryId, operationId,
  );
  revalidatePath("/settings");
}

export async function getRecentDeliveries(webhookId: string): Promise<WebhookDelivery[]> {
  const { businessId } = await getCallerContext();

  // Verify webhook belongs to business
  const sb = createAdminClient();
  const { data: wh } = await tbl(sb, "business_webhooks")
    .select("id")
    .eq("id", webhookId)
    .eq("business_id", businessId)
    .single();
  if (!wh) throw new Error("Webhook not found");

  const { data } = await tbl(sb, "webhook_deliveries")
    .select("id, webhook_id, event, status_code, success, created_at")
    .eq("webhook_id", webhookId)
    .order("created_at", { ascending: false })
    .limit(10);

  return (data ?? []).map((delivery: Omit<WebhookDelivery, "payload" | "response_body" | "error">) => ({
    ...delivery,
    payload: null,
    response_body: null,
    error: delivery.success ? null : "Delivery failed",
  })) as WebhookDelivery[];
}
