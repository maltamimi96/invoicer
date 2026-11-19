export function quoteConversionBlockReason(quote: { status: string; invoice_id?: string | null }): string | null {
  if (quote.invoice_id) return "This quote already has an invoice.";
  if (quote.status !== "accepted") return "Customer acceptance is required before creating an invoice.";
  return null;
}
