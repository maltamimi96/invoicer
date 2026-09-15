/**
 * Record a successful Revolut payment against an invoice. Mirrors
 * recordStripePayment (idempotent on (business_id, provider_payment_id), same
 * invoice + parent rollup and durable effects) but with provider "revolut"
 * and no Stripe-specific fee/application-fee lookup.
 */

import { recordCommittedPayment } from "@/lib/lifecycle/payments";
import { projectPaymentNow } from "@/lib/lifecycle/projector";
import { getLifecycleRolloutForBusiness, recordLifecycleRolloutObservation } from "@/lib/lifecycle/rollout";

interface RecordOpts {
  businessId: string;
  invoiceId: string;
  /** Revolut order id — the idempotency + provider payment id. */
  orderId: string;
  amount: number;
  /** Revolut processing fee, if known (often null until settled). */
  fee?: number | null;
  portalToken?: string | null;
  currency: string;
  effectiveAt: string;
}

/**
 * Drop cached renders of anything that shows this invoice's balance.
 *
 * Without this the dashboard keeps serving a paid invoice as unpaid until
 * something else happens to revalidate — which is what "I had to refresh"
 * looks like. Best-effort: a webhook must never fail because a cache tag
 * didn't clear, or the provider retries a payment we already recorded.
 */
async function revalidateInvoiceViews(invoiceId: string): Promise<void> {
  try {
    const { revalidatePath } = await import("next/cache");
    revalidatePath(`/invoices/${invoiceId}`);
    revalidatePath("/invoices");
    revalidatePath("/dashboard");
  } catch { /* not in a revalidatable context — nothing to do */ }
}

export async function recordRevolutPayment(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  opts: RecordOpts,
): Promise<{ created: boolean; projection: "projected" | "pending" }> {
  const acceptanceStartedAt = Date.now();
  const { businessId, invoiceId, orderId } = opts;

  const { data: invoice } = await sb.from("invoices")
    .select("id, total, amount_paid, parent_invoice_id, user_id, status, number, customer_id")
    .eq("id", invoiceId).eq("business_id", businessId).single();
  if (!invoice) {
    console.warn("[revolut] invoice not found for payment", invoiceId);
    throw new Error("Invoice not found for Revolut payment");
  }

  const recorded = await recordCommittedPayment(sb, {
    invoiceId,
    businessId,
    userId: invoice.user_id,
    amount: opts.amount,
    date: new Date().toISOString().slice(0, 10),
    method: "Revolut",
    reference: orderId,
    notes: null,
    provider: "revolut",
    providerPaymentId: orderId,
    providerFinalStatus: "completed",
    providerSessionId: null,
    providerFee: opts.fee ?? null,
    providerPlatformFee: null,
    providerGrossAmount: opts.amount,
    surchargeAmount: 0,
    providerAccountId: null,
    currency: opts.currency,
    effectiveAt: opts.effectiveAt,
  });
  const acceptanceMs = Date.now() - acceptanceStartedAt;
  const projectionStartedAt = Date.now();
  const projection = await projectPaymentNow(sb, recorded.outboxId, `revolut:${orderId}`);
  const projectionMs = Date.now() - projectionStartedAt;
  if (recorded.kind === "reused") return { created: false, projection };

  const rollout = await getLifecycleRolloutForBusiness(sb, businessId);
  if (rollout.writer_enabled) {
    await recordLifecycleRolloutObservation(sb, {
      operationKey: recorded.paymentId, businessId, acceptanceMs, projectionMs,
      succeeded: projection === "projected",
      mismatchKind: projection === "pending" ? "projection_pending" : null,
      occurredAt: new Date().toISOString(),
    });
  }

  await revalidateInvoiceViews(invoiceId);

  return { created: true, projection };
}
