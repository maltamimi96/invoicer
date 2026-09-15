import type { LifecycleDb } from "./accounts";

export interface AcceptQuoteResult {
  quoteId: string;
  leadId: string | null;
  alreadyAccepted: boolean;
}
/** Accept a token-attributed quote and advance only its originating lead. */
export async function acceptAttributedQuote(
  db: LifecycleDb,
  input: { businessId: string; quoteId: string; accountId: string },
): Promise<AcceptQuoteResult> {
  const { data, error } = await db.rpc("accept_quote_for_lead", {
    p_business_id: input.businessId,
    p_quote_id: input.quoteId,
    p_customer_id: input.accountId,
  }).single();
  if (error) {
    if (error.code === "23514") throw new Error("This quote can no longer be accepted");
    if (error.code === "P0002" || error.code === "42501") throw new Error("Quote not found or access denied");
    throw new Error(error.message);
  }
  if (!data?.quote_id) throw new Error("Quote not found or access denied");
  return {
    quoteId: data.quote_id,
    leadId: data.lead_id ?? null,
    alreadyAccepted: Boolean(data.already_accepted),
  };
}
