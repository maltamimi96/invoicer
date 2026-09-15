import { recordCommittedPayment } from "@/lib/lifecycle/payments";
import { projectPaymentNow } from "@/lib/lifecycle/projector";
/**
 * Shared Stripe payment recording — used by both the webhook (hosted Checkout)
 * and the off-session autopay charge engine, so a payment is recorded exactly
 * one way no matter how it was taken.
 *
 * Idempotent: keyed on (business_id, provider_payment_id) which has a unique
 * index, so a redelivered webhook + an inline record of the same PaymentIntent
 * can't double-insert.
 */

import type Stripe from "stripe";
import { fromStripeAmount, toStripeAmount } from "@/lib/stripe";
import { dispatchWebhook } from "@/lib/webhooks";

export function assertStripeConnectedAccount(
  configured: string | null | undefined,
  received: string | null | undefined,
): asserts received is string {
  if (!configured || !received || configured !== received) {
    throw new Error("Stripe connected account does not match this business");
  }
}

export function faceCreditFromProviderGross(
  originalFaceAmount: number, originalGrossAmount: number, correctionGrossAmount: number,
): number {
  const credit = Math.min(
    originalFaceAmount,
    Math.round((correctionGrossAmount * originalFaceAmount / originalGrossAmount) * 100) / 100,
  );
  if (![originalFaceAmount, originalGrossAmount, correctionGrossAmount, credit].every(Number.isFinite)
      || originalFaceAmount <= 0 || originalGrossAmount <= 0 || correctionGrossAmount <= 0 || credit <= 0) {
    throw new Error("Stripe correction amount is invalid");
  }
  return credit;
}

interface RecordOpts {
  businessId: string;
  invoiceId: string;
  piId: string;
  /** Checkout session id, if the payment came via hosted Checkout. */
  sessionId?: string | null;
  amount: number;
  /** Provider gross capture, including any card surcharge. */
  grossAmount?: number;
  currency: string;
  /** Connected account the charge lives on (for fee lookup). */
  connectedAcct?: string | null;
  /** Portal token for the receipt's "view invoice" link, if available. */
  portalToken?: string | null;
  /** Authoritative provider completion time when the caller already has it. */
  effectiveAt?: string | null;
}

/** Pull the Stripe processing fee + platform application fee for a PaymentIntent. */
async function lookupFees(
  stripe: Stripe,
  piId: string,
  connectedAcct: string | null | undefined,
  fallbackCurrency: string,
  expectedAmount: number,
): Promise<{ stripeFee: number; applicationFee: number; effectiveAt: string }> {
  let stripeFee = 0;
  let applicationFee = 0;
  const pi = await stripe.paymentIntents.retrieve(
      piId,
      { expand: ["latest_charge.balance_transaction"] },
      connectedAcct ? { stripeAccount: connectedAcct } : undefined,
    );
    if (pi.status !== "succeeded") throw new Error("Stripe payment is not final");
    const expectedCurrency = fallbackCurrency.toLowerCase();
    if (pi.currency.toLowerCase() !== expectedCurrency || (pi.amount_received || pi.amount) !== toStripeAmount(expectedAmount, fallbackCurrency)) {
      throw new Error("Stripe payment amount or currency does not match the invoice payment request");
    }
    const charge = pi.latest_charge && typeof pi.latest_charge === "object"
      ? (pi.latest_charge as Stripe.Charge)
      : null;
    if (!charge) throw new Error("Stripe payment has no completed charge");
    const effectiveAt = new Date(charge.created * 1000).toISOString();
      if (charge.application_fee_amount != null) {
        applicationFee = fromStripeAmount(charge.application_fee_amount, (charge.currency || fallbackCurrency).toUpperCase());
      }
      let bt = charge.balance_transaction && typeof charge.balance_transaction === "object"
        ? (charge.balance_transaction as Stripe.BalanceTransaction)
        : null;
      if (!bt && typeof charge.balance_transaction === "string") {
        bt = await stripe.balanceTransactions.retrieve(
          charge.balance_transaction,
          undefined,
          connectedAcct ? { stripeAccount: connectedAcct } : undefined,
        );
      }
      if (bt) stripeFee = fromStripeAmount(bt.fee, bt.currency.toUpperCase());
  return { stripeFee, applicationFee, effectiveAt };
}

/**
 * Record a successful Stripe payment against an invoice (idempotent), recompute
 * the invoice + any parent rollup, fire the merchant webhook, and email the
 * customer a receipt. Returns true if a new payment row was written.
 */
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

/** Money arriving is what makes someone a client — see lib/leads/promote.ts. */
export async function recordStripePayment(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  stripe: Stripe,
  opts: RecordOpts,
): Promise<{ created: boolean; projection: "projected" | "pending" }> {
  const { businessId, invoiceId, piId } = opts;

  const { data: business } = await sb.from("businesses")
    .select("stripe_account_id").eq("id", businessId).maybeSingle();
  assertStripeConnectedAccount(business?.stripe_account_id, opts.connectedAcct);

  const { data: invoice } = await sb.from("invoices")
    .select("id, total, amount_paid, parent_invoice_id, user_id, status, number, customer_id")
    .eq("id", invoiceId).eq("business_id", businessId).single();
  if (!invoice) {
    console.warn("[stripe] invoice not found for payment", invoiceId);
    throw new Error("Invoice not found for Stripe payment");
  }

  const fees = await lookupFees(stripe, piId, opts.connectedAcct, opts.currency, opts.grossAmount ?? opts.amount);
  const effectiveAt = fees.effectiveAt ?? opts.effectiveAt ?? new Date().toISOString();

  const recorded = await recordCommittedPayment(sb, {
    invoiceId,
    businessId,
    userId: invoice.user_id,
    amount: opts.amount,
    date: new Date().toISOString().slice(0, 10),
    method: "Stripe (card)",
    reference: piId,
    notes: null,
    provider: "stripe",
    providerPaymentId: piId,
    providerSessionId: opts.sessionId ?? null,
    providerFee: fees.stripeFee || null,
    providerPlatformFee: fees.applicationFee || null,
    providerGrossAmount: opts.grossAmount ?? opts.amount,
    surchargeAmount: (opts.grossAmount ?? opts.amount) - opts.amount,
    providerAccountId: opts.connectedAcct,
    currency: opts.currency,
    effectiveAt,
  });
  const projection = await projectPaymentNow(sb, recorded.outboxId, `stripe:${piId}`);
  if (recorded.kind === "reused") return { created: false, projection };

  await revalidateInvoiceViews(invoiceId);

  try {
    dispatchWebhook(businessId, "payment.received", {
      invoice_id: invoiceId, amount: opts.amount, provider: "stripe", stripe_payment_intent_id: piId,
    });
  } catch { /* never blocks */ }

  try {
    await sendPaymentReceipt(sb, { businessId, invoiceId, amount: opts.amount, portalToken: opts.portalToken ?? null });
  } catch (err) {
    console.warn("[stripe] receipt email failed", err);
  }

  return { created: true, projection };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function sendPaymentReceipt(sb: any, opts: { businessId: string; invoiceId: string; amount: number; portalToken: string | null }) {
  const { data: invoice } = await sb.from("invoices")
    .select("id, number, total, amount_paid, customer_id")
    .eq("id", opts.invoiceId).eq("business_id", opts.businessId).single();
  if (!invoice) return;

  const [{ data: business }, { data: customer }] = await Promise.all([
    sb.from("businesses").select("name, email, phone, currency").eq("id", opts.businessId).single(),
    invoice.customer_id
      ? sb.from("customers").select("name, email").eq("id", invoice.customer_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  if (!customer?.email) return;

  const { getResolvedEmailTemplate } = await import("@/lib/emails/templates");
  const { paymentReceiptEmailHtml, paymentReceiptEmailSubject } = await import("@/lib/emails/payment-receipt");
  const { sendEmail, buildBusinessFrom } = await import("@/lib/email");

  const template = await getResolvedEmailTemplate(sb, opts.businessId, "payment_receipt");
  const base = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "";
  const portalUrl = opts.portalToken && base ? `${base}/portal/${opts.portalToken}/invoice/${invoice.id}` : null;
  const args = {
    invoice, customer, business,
    amount: opts.amount,
    paymentDate: new Date().toISOString(),
    paymentMethod: "Stripe (card)",
  };

  await sendEmail({
    to: customer.email,
    subject: paymentReceiptEmailSubject(args, template),
    html: paymentReceiptEmailHtml({ ...args, portalUrl, template }),
    from: business?.name ? buildBusinessFrom({ name: business.name, localPart: "invoices" }) : undefined,
    replyTo: business?.email || undefined,
    tags: { business_id: opts.businessId, doc_type: "payment_receipt", doc_id: invoice.id },
  });
}
