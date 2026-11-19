import type { LifecycleDb } from "./accounts";
import { assertBusinessAction } from "../authz/business-action-server";
import { issueQuoteAcceptanceCapability } from "./quotes";

/** Explicit issuance only: the RPC rotates previous links and stores only a hash. */
export async function issueSharedQuoteAcceptance(db: LifecycleDb, input: {
  businessId: string; actorUserId: string; quoteId: string; customerId: string;
}): Promise<string> {
  await assertBusinessAction(db, input.actorUserId, input.businessId, "sales_write");
  const { data: quote, error } = await db.from("quotes")
    .select("id, customer_id, lead_id, status, expiry_date, invoice_id")
    .eq("business_id", input.businessId).eq("id", input.quoteId)
    .eq("customer_id", input.customerId).maybeSingle();
  if (error || !quote) throw new Error("Quote not found or access denied");
  if (quote.status === "draft") throw new Error("Mark this quote as sent before generating an acceptance link.");
  if (!quote.lead_id || quote.invoice_id || quote.status !== "sent") {
    throw new Error("Only an unconverted sent quote linked to a lead can be shared for acceptance.");
  }
  const now = Date.now();
  // Date-only quote expiry is inclusive; never issue beyond it or fourteen days.
  const quoteExpiry = quote.expiry_date
    ? Date.parse(`${quote.expiry_date}T23:59:59.999Z`) : Infinity;
  const expires = Math.min(now + 14 * 86_400_000, quoteExpiry);
  if (!Number.isFinite(expires) || expires <= now) throw new Error("This quote has expired.");
  return issueQuoteAcceptanceCapability(db, {
    ...input, expiresAt: new Date(expires).toISOString(),
  });
}
