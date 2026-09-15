import { NextResponse, type NextRequest } from "next/server";
import type Stripe from "stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { getStripe, fromStripeAmount } from "@/lib/stripe";
import { assertStripeConnectedAccount, faceCreditFromProviderGross, recordStripePayment } from "@/lib/stripe-payments";
import { recordPaymentReversal } from "@/lib/lifecycle/payments";
import { projectPaymentNow } from "@/lib/lifecycle/projector";

export const runtime = "nodejs";
// Disable Next's default body parsing so we get the raw bytes for signature verification.
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "STRIPE_WEBHOOK_SECRET not set" }, { status: 500 });
  }

  const sig = request.headers.get("stripe-signature");
  if (!sig) return NextResponse.json({ error: "Missing signature" }, { status: 400 });

  const stripe = getStripe();
  let event: Stripe.Event;
  try {
    const raw = await request.text();
    event = stripe.webhooks.constructEvent(raw, sig, secret);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid signature";
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  try {
    let projection: "projected" | "pending" | undefined;
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        projection = await handleCheckoutCompleted(event);
        break;
      case "payment_intent.succeeded":
        projection = await handlePaymentIntentSucceeded(event);
        break;
      case "refund.created":
      case "refund.updated":
      case "charge.dispute.created":
        projection = await handlePaymentCorrection(event);
        break;
      case "account.updated":
        await handleAccountUpdated(event);
        break;
      default:
        // No-op for events we don't act on.
        break;
    }
    if (projection === "pending") console.warn("[stripe.webhook] payment recorded; customer update pending", event.id);
    return NextResponse.json({ received: true, projection });
  } catch (err) {
    console.error("[stripe.webhook] handler failed", event.type, err);
    return NextResponse.json({ error: "Handler failed" }, { status: 500 });
  }

}

async function handlePaymentCorrection(event: Stripe.Event): Promise<"projected" | "pending"> {
  const stripe = getStripe();
  const connectedAcct = typeof event.account === "string" ? event.account : null;
  if (!connectedAcct) throw new Error("Stripe correction is missing its connected account");

  let paymentIntentId: string | null = null;
  let amountMinor = 0;
  let currency = "";
  let effectiveAt = "";
  let kind: "refund" | "dispute";
  let providerEventId: string;
  if (event.type === "refund.created" || event.type === "refund.updated") {
    const refund = event.data.object as Stripe.Refund;
    if (refund.status && refund.status !== "succeeded") throw new Error("Stripe refund is not final");
    const chargeId = typeof refund.charge === "string" ? refund.charge : refund.charge?.id;
    if (!chargeId) throw new Error("Stripe refund has no charge");
    const charge = await stripe.charges.retrieve(chargeId, {}, { stripeAccount: connectedAcct });
    paymentIntentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id ?? null;
    amountMinor = refund.amount; currency = refund.currency; effectiveAt = new Date(refund.created * 1000).toISOString(); kind = "refund";
    providerEventId = `refund:${refund.id}`;
  } else {
    const dispute = event.data.object as Stripe.Dispute;
    const chargeId = typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id;
    if (!chargeId) throw new Error("Stripe dispute has no charge");
    const charge = await stripe.charges.retrieve(chargeId, {}, { stripeAccount: connectedAcct });
    paymentIntentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id ?? null;
    amountMinor = dispute.amount; currency = dispute.currency; effectiveAt = new Date(dispute.created * 1000).toISOString(); kind = "dispute";
    providerEventId = `dispute:${dispute.id}`;
  }
  if (!paymentIntentId) throw new Error("Stripe correction has no payment intent");

  const sb = createAdminClient();
  const { data: original } = await (sb as any).from("payments")
    .select("id, business_id, amount, provider_gross_amount").eq("provider", "stripe").eq("provider_payment_id", paymentIntentId).maybeSingle();
  if (!original) throw new Error("Original Stripe payment evidence was not found");
  const { data: business } = await (sb as any).from("businesses")
    .select("stripe_account_id").eq("id", original.business_id).maybeSingle();
  if (business?.stripe_account_id !== connectedAcct) throw new Error("Stripe connected account does not match this business");
  const grossCorrection = fromStripeAmount(amountMinor, currency.toUpperCase());
  const originalGross = Number(original.provider_gross_amount ?? original.amount);
  const faceAmount = Number(original.amount);
  const faceCorrection = faceCreditFromProviderGross(faceAmount, originalGross, grossCorrection);
  const reversal = await recordPaymentReversal(sb, {
    businessId: original.business_id, originalPaymentId: original.id, kind,
    amount: faceCorrection, effectiveAt,
    reason: kind === "refund" ? "Stripe refund" : "Stripe dispute",
    provider: "stripe", providerEventId,
  });
  return projectPaymentNow(sb, reversal.outboxId, `stripe-correction:${event.id}`);
}

async function handleAccountUpdated(event: Stripe.Event) {
  const account = event.data.object as Stripe.Account;
  const sb = createAdminClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (sb as any).from("businesses").update({
    stripe_charges_enabled:   !!account.charges_enabled,
    stripe_payouts_enabled:   !!account.payouts_enabled,
    stripe_details_submitted: !!account.details_submitted,
    stripe_country:           account.country ?? null,
  }).eq("stripe_account_id", account.id);
}

async function handleCheckoutCompleted(event: Stripe.Event): Promise<"projected" | "pending" | undefined> {
  const session = event.data.object as Stripe.Checkout.Session;
  const connectedAcct = typeof event.account === "string" ? event.account : null;

  // Setup mode = the customer saved a card on file (no payment taken).
  if (session.mode === "setup") {
    await handleCardSaved(session, connectedAcct);
    return;
  }

  if (session.payment_status !== "paid") return;

  const invoiceId = session.metadata?.kirei_invoice_id;
  const businessId = session.metadata?.kirei_business_id;
  if (!invoiceId || !businessId) {
    console.warn("[stripe.webhook] session missing kirei_invoice_id/business_id", session.id);
    return;
  }
  const piId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (!piId) {
    console.warn("[stripe.webhook] session has no payment_intent", session.id);
    return;
  }

  const currency = session.currency?.toUpperCase() ?? "USD";
  // Credit the invoice with the face amount; a card surcharge (kirei_amount <
  // amount_total) just covers processing fees and isn't part of the invoice.
  const faceAmount = session.metadata?.kirei_amount != null
    ? Number(session.metadata.kirei_amount)
    : fromStripeAmount(session.amount_total ?? 0, currency);

  const sb = createAdminClient();
  const recorded = await recordStripePayment(sb, getStripe(), {
    businessId, invoiceId, piId, sessionId: session.id, amount: faceAmount,
    grossAmount: fromStripeAmount(session.amount_total ?? 0, currency), currency,
    connectedAcct, portalToken: session.metadata?.kirei_portal_token ?? null,
  });
  return recorded.projection;
}

/**
 * Off-session autopay charges record themselves inline, but if a
 * payment_intent.succeeded is also delivered here we record it too (idempotent).
 * Only acts on PaymentIntents we tagged with kirei_invoice_id — hosted-Checkout
 * PIs carry no such metadata and are handled via the session event above.
 */
async function handlePaymentIntentSucceeded(event: Stripe.Event): Promise<"projected" | "pending" | undefined> {
  const pi = event.data.object as Stripe.PaymentIntent;
  const invoiceId = pi.metadata?.kirei_invoice_id;
  const businessId = pi.metadata?.kirei_business_id;
  if (!invoiceId || !businessId) return;

  const connectedAcct = typeof event.account === "string" ? event.account : null;
  const currency = (pi.currency ?? "usd").toUpperCase();
  const faceAmount = pi.metadata?.kirei_amount != null
    ? Number(pi.metadata.kirei_amount)
    : fromStripeAmount(pi.amount_received ?? pi.amount ?? 0, currency);
  const surcharge = Number(pi.metadata?.kirei_surcharge ?? 0);

  const sb = createAdminClient();
  const recorded = await recordStripePayment(sb, getStripe(), {
    businessId, invoiceId, piId: pi.id, amount: faceAmount, grossAmount: faceAmount + surcharge, currency,
    connectedAcct, portalToken: pi.metadata?.kirei_portal_token ?? null,
  });
  return recorded.projection;
}

/** Persist a newly-saved card on file (from a setup-mode Checkout session). */
async function handleCardSaved(session: Stripe.Checkout.Session, connectedAcct: string | null) {
  const customerId = session.metadata?.kirei_customer_id;
  const businessId = session.metadata?.kirei_business_id;
  if (!customerId || !businessId) {
    console.warn("[stripe.webhook] setup session missing kirei_customer_id/business_id", session.id);
    return;
  }
  const setupIntentId = typeof session.setup_intent === "string" ? session.setup_intent : session.setup_intent?.id;
  if (!setupIntentId) return;

  const sb = createAdminClient();
  const { data: business } = await (sb as any).from("businesses")
    .select("stripe_account_id").eq("id", businessId).maybeSingle();
  assertStripeConnectedAccount(business?.stripe_account_id, connectedAcct);
  const stripe = getStripe();
  const opts = connectedAcct ? { stripeAccount: connectedAcct } : undefined;

  const si = await stripe.setupIntents.retrieve(setupIntentId, { expand: ["payment_method"] }, opts);
  const pm = si.payment_method && typeof si.payment_method === "object"
    ? (si.payment_method as Stripe.PaymentMethod)
    : null;
  const pmId = pm?.id ?? (typeof si.payment_method === "string" ? si.payment_method : null);
  if (!pmId) return;

  const card = pm?.card ?? null;
  const stripeCustomerId = typeof session.customer === "string" ? session.customer : session.customer?.id ?? null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (sb as any).from("customers").update({
    stripe_customer_id: stripeCustomerId,
    stripe_payment_method_id: pmId,
    stripe_pm_brand: card?.brand ?? null,
    stripe_pm_last4: card?.last4 ?? null,
    stripe_pm_exp: card ? `${String(card.exp_month).padStart(2, "0")}/${String(card.exp_year).slice(-2)}` : null,
    autopay_enabled: true,
  }).eq("id", customerId).eq("business_id", businessId);
}
