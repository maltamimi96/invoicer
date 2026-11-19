import type { Quote } from "@/types/database";

/** Identity links are immutable in the generic quote-update action. */
export function quoteEditorUpdate(payload: Partial<Quote>, existing: Pick<Quote, "customer_id" | "invoice_id">): Partial<Quote> {
  if ((payload.customer_id ?? null) !== (existing.customer_id ?? null)
    || (payload.invoice_id ?? null) !== (existing.invoice_id ?? null)) {
    throw new Error("The client and linked invoice cannot be changed on an existing quote.");
  }
  const { customer_id: _customer, invoice_id: _invoice, ...update } = payload;
  return update;
}
