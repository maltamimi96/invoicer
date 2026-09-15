import type { SupabaseClient } from "@supabase/supabase-js";

export class LedgerError extends Error {}

export type SettleResult = {
  inserted: boolean;
  balancingAmount: number;
  amountPaid: number;
  projection: "pending";
};

export function newOperationId(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    const value = character === "x" ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

export async function recordOfflinePayment(
  supabase: SupabaseClient,
  opts: { businessId: string; invoiceId: string; userId: string; amount: number; method: string; operationId: string; reference?: string },
): Promise<{ paymentId: string; projection: "pending" }> {
  if (!Number.isFinite(opts.amount) || opts.amount <= 0) throw new LedgerError("Payment amount must be positive");
  const op = opts.operationId;
  const { data, error } = await supabase.rpc("record_offline_payment", {
    p_business_id: opts.businessId,
    p_invoice_id: opts.invoiceId,
    p_amount: opts.amount,
    p_effective_at: new Date().toISOString(),
    p_method: opts.method,
    p_reference: opts.reference ?? `mobile:${op}`,
    p_notes: "Recorded from the mobile app",
    p_operation_id: op,
    p_actor_id: opts.userId,
  }).single();
  const row = data as { payment_id?: string } | null;
  if (error || !row?.payment_id) throw new LedgerError(error?.message ?? "Couldn't record payment evidence");
  return { paymentId: row.payment_id, projection: "pending" };
}

export async function settleInvoiceToPaid(
  supabase: SupabaseClient,
  opts: { businessId: string; invoiceId: string; userId: string | undefined; operationId: string; date?: string },
): Promise<SettleResult> {
  if (!opts.userId) throw new LedgerError("You must be signed in to record a payment");
  const { data: invoice, error } = await supabase.from("invoices")
    .select("total, amount_paid").eq("id", opts.invoiceId).eq("business_id", opts.businessId).maybeSingle();
  if (error || !invoice) throw new LedgerError(error?.message ?? "Invoice not found");
  const balance = Math.max(0, Number(invoice.total) - Number(invoice.amount_paid));
  if (balance <= 0.01) return { inserted: false, balancingAmount: 0, amountPaid: Number(invoice.amount_paid), projection: "pending" };
  await recordOfflinePayment(supabase, {
    businessId: opts.businessId, invoiceId: opts.invoiceId, userId: opts.userId,
    amount: balance, method: "Manual — marked paid", operationId: opts.operationId,
  });
  return { inserted: true, balancingAmount: balance, amountPaid: Number(invoice.amount_paid), projection: "pending" };
}
