import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret } from "@/lib/crypto";
import { fromRevolutAmount, retrieveRevolutOrder, revolutCorrectionAmount, revolutOrderIsPaid, verifyRevolutSignature, type RevolutMode } from "@/lib/revolut";
import { recordRevolutPayment } from "@/lib/revolut-payments";
import { recordPaymentReversal } from "@/lib/lifecycle/payments";
import { projectPaymentNow } from "@/lib/lifecycle/projector";

// Revolut webhook. Payload carries an order id; we map it back to the business,
// verify the signature against THAT business's webhook secret, then re-fetch the
// order from Revolut to authoritatively confirm it's paid before recording.
export async function POST(req: NextRequest) {
  const raw = await req.text();

  let payload: { event?: string; event_id?: string; order_id?: string };
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Bad JSON" }, { status: 400 });
  }

  const orderId = payload.order_id;
  if (!orderId) return NextResponse.json({ ok: true }); // nothing to reconcile

  try {
    const sb = createAdminClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const t = (n: string) => (sb as any).from(n);

    const { data: map } = await t("revolut_orders")
      .select("business_id, invoice_id, amount, currency, portal_token").eq("order_id", orderId).maybeSingle();
    if (!map) return NextResponse.json({ ok: true }); // unknown order — not ours

    const { data: biz } = await t("businesses")
      .select("revolut_secret_enc, revolut_webhook_secret_enc, revolut_mode, currency").eq("id", map.business_id).maybeSingle();
    if (!biz?.revolut_secret_enc) return NextResponse.json({ ok: true });

    if (!biz.revolut_webhook_secret_enc) {
      return NextResponse.json({ error: "Webhook verification is not configured" }, { status: 503 });
    }
    const ok = verifyRevolutSignature({
      rawBody: raw,
      signatureHeader: req.headers.get("revolut-signature"),
      timestamp: req.headers.get("revolut-request-timestamp"),
      secret: decryptSecret(biz.revolut_webhook_secret_enc),
    });
    if (!ok) return NextResponse.json({ error: "Bad signature" }, { status: 401 });

    // Authoritative confirmation: re-fetch the order rather than trusting the event.
    const secret = decryptSecret(biz.revolut_secret_enc);
    const mode = (biz.revolut_mode as RevolutMode) ?? "sandbox";
    const order = await retrieveRevolutOrder(secret, mode, orderId);
    const normalizedState = String(order.state ?? "").toLowerCase();
    if (["refunded", "reversed"].includes(normalizedState)) {
      const { data: original } = await t("payments").select("id")
        .eq("business_id", map.business_id).eq("provider", "revolut").eq("provider_payment_id", orderId).maybeSingle();
      if (!original) throw new Error("Original Revolut payment evidence was not found");
      const providerTime = order.updated_at;
      if (!providerTime) throw new Error("Revolut correction has no authoritative effective time");
      const correction = revolutCorrectionAmount(order);
      if (!correction || correction.currency !== String(map.currency).toUpperCase()) {
        throw new Error("Revolut correction has no authoritative amount or currency");
      }
      const { data: priorCorrections } = await t("payments").select("amount")
        .eq("business_id", map.business_id).eq("reverses_payment_id", original.id).eq("evidence_status", "committed");
      const previouslyRecorded = (priorCorrections ?? []).reduce(
        (sum: number, row: { amount?: number | string }) => sum + Number(row.amount ?? 0), 0,
      );
      const correctionDelta = Math.round((correction.amount - previouslyRecorded) * 100) / 100;
      if (correctionDelta <= 0) return NextResponse.json({ ok: true, duplicate: true });
      const effectiveAt = typeof providerTime === "number"
        ? new Date(providerTime < 1_000_000_000_000 ? providerTime * 1000 : providerTime).toISOString()
        : new Date(providerTime).toISOString();
      const reversal = await recordPaymentReversal(sb, {
        businessId: map.business_id, originalPaymentId: original.id, kind: "refund",
        amount: correctionDelta, effectiveAt, reason: `Revolut ${normalizedState}`,
        provider: "revolut", providerEventId: payload.event_id ?? `${payload.event ?? normalizedState}:${orderId}:${effectiveAt}`,
      });
      const projection = await projectPaymentNow(sb, reversal.outboxId, `revolut-correction:${orderId}`);
      return NextResponse.json({ ok: true, projection });
    }
    if (!revolutOrderIsPaid(order.state)) return NextResponse.json({ ok: true }); // not paid (yet)
    const orderAmount = order.order_amount ?? order.amount;
    const providerCurrency = String(orderAmount?.currency ?? order.currency ?? "").toUpperCase();
    const providerMinor = Number(orderAmount?.value ?? orderAmount);
    if (!providerCurrency || !Number.isFinite(providerMinor)) {
      throw new Error("Revolut order is missing authoritative amount or currency");
    }
    const expectedCurrency = String(map.currency).toUpperCase();
    if (providerCurrency !== expectedCurrency || Math.abs(fromRevolutAmount(providerMinor) - Number(map.amount)) > 0.00001) {
      throw new Error("Revolut order amount or currency does not match the invoice payment request");
    }
    const providerTime = order.updated_at ?? order.created_at;
    if (!providerTime) throw new Error("Revolut order has no authoritative completion time");
    const effectiveAt = typeof providerTime === "number"
      ? new Date(providerTime < 1_000_000_000_000 ? providerTime * 1000 : providerTime).toISOString()
      : new Date(providerTime).toISOString();

    const recorded = await recordRevolutPayment(sb, {
      businessId: map.business_id,
      invoiceId: map.invoice_id,
      orderId,
      amount: Number(map.amount),
      portalToken: map.portal_token ?? null,
      currency: providerCurrency,
      effectiveAt,
    });
    if (recorded.projection === "pending") console.warn("[revolut/webhook] payment recorded; customer update pending", orderId);

    return NextResponse.json({ ok: true, projection: recorded.projection });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[revolut/webhook]", message);
    return NextResponse.json({ error: "Payment event could not be processed" }, { status: 500 });
  }
}
