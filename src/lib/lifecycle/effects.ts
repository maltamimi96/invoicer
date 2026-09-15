import { buildBusinessFrom, sendEmail } from "@/lib/email";
import { appUrl } from "@/lib/app-url";
import { paymentReceiptEmailHtml, paymentReceiptEmailSubject } from "@/lib/emails/payment-receipt";
import { getResolvedEmailTemplate } from "@/lib/emails/templates";
import { deliverDurableWebhook } from "@/lib/webhooks";
import type { Business, Customer, Invoice, WebhookEvent } from "@/types/database";
import type { LifecycleDb } from "./accounts";

export type LifecycleEffectType = "payment_receipt" | "payment_webhook" | "customer_webhook" | "invoice_webhook";

export interface LifecycleEffectClaim {
  id: string;
  business_id: string;
  effect_key: string;
  effect_type: LifecycleEffectType;
  payment_id: string;
  customer_id: string;
  invoice_id: string;
  payload: Record<string, unknown>;
  claim_token: string;
}

export type EffectRunResult = {
  claimed: number;
  delivered: number;
  retried: number;
  deadLettered: number;
};

export async function beginLifecycleEffectRun(db: LifecycleDb, workerId: string): Promise<string> {
  if (!workerId.trim()) throw new Error("Effect worker ID is required");
  const { data, error } = await db.rpc("begin_customer_lifecycle_effect_run", { p_worker_id: workerId });
  if (error || typeof data !== "string" || !data) {
    throw new Error(error?.message ?? "Could not begin lifecycle effect run");
  }
  return data;
}

export async function finishLifecycleEffectRun(
  db: LifecycleDb,
  workerId: string,
  runToken: string,
  errorMessage: string | null,
): Promise<void> {
  const { data, error } = await db.rpc("finish_customer_lifecycle_effect_run", {
    p_worker_id: workerId,
    p_run_token: runToken,
    p_error: errorMessage,
  });
  if (error || data !== true) throw new Error(error?.message ?? "Could not finish lifecycle effect run");
}

type EffectAdapters = {
  receipt: (db: LifecycleDb, effect: LifecycleEffectClaim) => Promise<void>;
  webhook: (effect: LifecycleEffectClaim, event: WebhookEvent, data: Record<string, unknown>) => Promise<void>;
};

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Effect payload has no ${label}`);
  }
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`Effect payload has no ${label}`);
  return value;
}

async function deliverReceipt(db: LifecycleDb, effect: LifecycleEffectClaim): Promise<void> {
  const payment = object(effect.payload.payment, "payment snapshot");
  const invoice = object(effect.payload.invoice, "invoice snapshot");
  const customer = object(effect.payload.customer, "customer snapshot");
  const customerEmail = customer.email;
  if (customerEmail == null || customerEmail === "") return;
  if (typeof customerEmail !== "string") throw new Error("Effect customer email is invalid");

  const { data: business, error } = await db.from("businesses")
    .select("id, name, email, phone, currency")
    .eq("id", effect.business_id)
    .single();
  if (error || !business) throw new Error(error?.message ?? "Effect business not found");
  const { data: portal, error: portalError } = await db.from("customer_portal_tokens")
    .select("token")
    .eq("business_id", effect.business_id)
    .eq("customer_id", effect.customer_id)
    .is("revoked_at", null)
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (portalError) throw new Error(portalError.message ?? "Could not resolve receipt portal link");
  const portalUrl = typeof portal?.token === "string" && portal.token
    ? `${appUrl()}/portal/${portal.token}/invoice/${effect.invoice_id}` : null;

  const invoiceSnapshot = {
    id: effect.invoice_id,
    number: string(invoice.number, "invoice number"),
    total: Number(invoice.total),
    amount_paid: Number(invoice.amount_paid),
  } as Invoice;
  const customerSnapshot = {
    id: effect.customer_id,
    name: typeof customer.name === "string" ? customer.name : "Customer",
    email: customerEmail,
  } as Customer;
  const businessSnapshot = business as Business;
  const args = {
    invoice: invoiceSnapshot,
    customer: customerSnapshot,
    business: businessSnapshot,
    amount: Number(payment.amount),
    paymentDate: string(payment.effective_at, "payment effective time"),
    paymentMethod: typeof payment.method === "string" && payment.method
      ? payment.method
      : typeof payment.provider === "string" && payment.provider ? payment.provider : "Offline payment",
  };
  if (!Number.isFinite(args.amount) || args.amount <= 0) throw new Error("Effect payment amount is invalid");
  const template = await getResolvedEmailTemplate(db, effect.business_id, "payment_receipt");
  await sendEmail({
    to: customerEmail,
    subject: paymentReceiptEmailSubject(args, template),
    html: paymentReceiptEmailHtml({ ...args, portalUrl, template }),
    from: buildBusinessFrom({ name: businessSnapshot.name, localPart: "invoices" }),
    replyTo: businessSnapshot.email || undefined,
    tags: { business_id: effect.business_id, doc_type: "payment_receipt", doc_id: effect.invoice_id },
    idempotencyKey: effect.effect_key,
  });
}

async function deliverWebhookEffect(
  effect: LifecycleEffectClaim,
  event: WebhookEvent,
  data: Record<string, unknown>,
): Promise<void> {
  const payment = object(effect.payload.payment, "payment snapshot");
  await deliverDurableWebhook(
    effect.business_id,
    event,
    { ...data, payment, payment_id: effect.payment_id },
    effect.effect_key,
    string(payment.effective_at, "payment effective time"),
  );
}

const defaultAdapters: EffectAdapters = {
  receipt: deliverReceipt,
  webhook: deliverWebhookEffect,
};

/** Claim and deliver at most `limit` durable post-payment effects. */
export async function processLifecycleEffects(
  db: LifecycleDb,
  workerId: string,
  limit = 20,
  adapters: EffectAdapters = defaultAdapters,
): Promise<EffectRunResult> {
  if (!workerId.trim()) throw new Error("Effect worker ID is required");
  const boundedLimit = Math.max(1, Math.min(50, Math.trunc(limit)));
  const { data, error } = await db.rpc("claim_customer_lifecycle_effects", {
    p_worker_id: workerId,
    p_limit: boundedLimit,
    p_lease_seconds: 60,
  });
  if (error) throw new Error(error.message ?? "Could not claim lifecycle effects");
  const claims = (data ?? []) as LifecycleEffectClaim[];
  const result: EffectRunResult = { claimed: claims.length, delivered: 0, retried: 0, deadLettered: 0 };

  const processEffect = async (effect: LifecycleEffectClaim): Promise<"delivered" | "retried" | "dead_letter"> => {
    if (!effect.id || !effect.claim_token || !effect.effect_key) {
      throw new Error("Lifecycle effect claim is missing lease identity");
    }
    try {
      if (effect.effect_type === "payment_receipt") {
        await adapters.receipt(db, effect);
      } else if (effect.effect_type === "payment_webhook") {
        const payment = object(effect.payload.payment, "payment snapshot");
        await adapters.webhook(effect, "payment.received", {
          invoice_id: effect.invoice_id,
          customer_id: effect.customer_id,
          ...payment,
        });
      } else if (effect.effect_type === "customer_webhook") {
        await adapters.webhook(effect, "customer.updated", object(effect.payload.customer, "customer snapshot"));
      } else if (effect.effect_type === "invoice_webhook") {
        await adapters.webhook(effect, "invoice.updated", object(effect.payload.invoice, "invoice snapshot"));
      } else {
        throw new Error(`Unsupported lifecycle effect: ${String(effect.effect_type)}`);
      }
      const { data: completed, error: completeError } = await db.rpc("complete_customer_lifecycle_effect", {
        p_effect_id: effect.id,
        p_worker_id: workerId,
        p_claim_token: effect.claim_token,
      });
      if (completeError || completed !== true) throw new Error(completeError?.message ?? "Effect lease was lost before completion");
      return "delivered";
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      const { data: failed, error: failError } = await db.rpc("fail_customer_lifecycle_effect", {
        p_effect_id: effect.id,
        p_worker_id: workerId,
        p_claim_token: effect.claim_token,
        p_error: message,
        p_retry_after_seconds: null,
      });
      if (failError) throw new Error(failError.message ?? "Could not release failed lifecycle effect");
      const failure = Array.isArray(failed) ? failed[0] : failed;
      return failure?.status === "dead_letter" ? "dead_letter" : "retried";
    }
  };

  // External calls run in small concurrent chunks so a slow endpoint cannot
  // consume the entire cron duration, while still bounding provider pressure.
  for (let index = 0; index < claims.length; index += 5) {
    const settled = await Promise.allSettled(claims.slice(index, index + 5).map(processEffect));
    const fatal = settled.find((item): item is PromiseRejectedResult => item.status === "rejected");
    for (const item of settled) {
      if (item.status !== "fulfilled") continue;
      if (item.value === "delivered") result.delivered++;
      else if (item.value === "dead_letter") result.deadLettered++;
      else result.retried++;
    }
    if (fatal) throw fatal.reason;
  }
  return result;
}

export type LifecycleHealth = {
  business_id: string;
  ready_count: number;
  processing_count: number;
  dead_letter_count: number;
  expired_lease_count: number;
  stale_expired_lease_count: number;
  lag_seconds: number;
  projection_backlog_count: number;
  projection_expired_lease_count: number;
  projection_stale_expired_lease_count: number;
  projection_lag_seconds: number;
  last_worker_started_at: string | null;
  last_worker_completed_at: string | null;
  last_worker_failed_at: string | null;
  worker_running: boolean;
  worker_last_error: string | null;
  scheduler_missed_run: boolean;
  backlog_breach: boolean;
  lease_breach: boolean;
  missed_run: boolean;
  health_status: "healthy" | "backlog" | "missed_run" | "expired_lease" | "dead_letter";
};

export async function readLifecycleHealth(db: LifecycleDb): Promise<LifecycleHealth[]> {
  const { data, error } = await db.from("customer_lifecycle_effect_health").select("*");
  if (error) throw new Error(error.message ?? "Could not read lifecycle worker health");
  return (data ?? []) as LifecycleHealth[];
}

export function lifecycleHealthIsAlertable(rows: LifecycleHealth[]): boolean {
  return rows.some((row) => row.health_status === "dead_letter"
    || row.health_status === "expired_lease" || row.health_status === "missed_run"
    || row.health_status === "backlog");
}
