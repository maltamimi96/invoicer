import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Mobile-local mirror of src/lib/payments/{recompute,settle}.ts.
 *
 * The web/MCP paths fixed the "mark paid" and "record payment" defects by
 * making the payments ledger the source of truth: `amount_paid` is always a
 * projection of the ledger (own payments + child-invoice collections), never
 * a value incremented in place. Mobile talks to Supabase directly with the
 * signed-in user's own JWT (no server actions to call), so this file
 * reimplements the same rule against the same tables. If the server-side
 * files change, this needs the same change — there is no shared import
 * across the client/server boundary here, only a shared contract.
 */

export const PAID_TOLERANCE = 0.01;
export const MARKED_PAID_METHOD = "Manual — marked paid";
const FROZEN_STATUSES = new Set(["cancelled", "draft"]);

export class LedgerError extends Error {}

function sumColumn(rows: unknown, column: string): number {
  return ((rows ?? []) as Record<string, unknown>[]).reduce(
    (total, row) => total + Number(row[column] ?? 0),
    0,
  );
}

/**
 * What has actually been collected against an invoice: its own `payments`
 * rows plus whatever its child invoices (progress/deposit billing) have
 * collected. Both sources must count, or a progress-billed parent reads
 * unpaid while its children hold the money.
 */
export async function collectedForInvoice(
  supabase: SupabaseClient,
  businessId: string,
  invoiceId: string,
): Promise<number> {
  const [{ data: directs, error: directsError }, { data: childCollections, error: childError }] =
    await Promise.all([
      supabase.from("payments").select("amount").eq("invoice_id", invoiceId).eq("business_id", businessId),
      supabase.from("invoices").select("amount_paid").eq("parent_invoice_id", invoiceId).eq("business_id", businessId),
    ]);
  if (directsError) throw new LedgerError(`Couldn't read payments: ${directsError.message}`);
  if (childError) throw new LedgerError(`Couldn't read child invoices: ${childError.message}`);
  return sumColumn(directs, "amount") + sumColumn(childCollections, "amount_paid");
}

/**
 * Recompute one invoice's `amount_paid`/`status` from the ledger and write
 * it. Idempotent — safe to call after every ledger-affecting write (a new
 * payment, a settle, a child invoice's own recompute). Throws on any read or
 * write failure rather than resolving quietly, since a swallowed error here
 * is exactly the "UI says paid, ledger says otherwise" defect this exists to
 * close.
 */
export async function recomputeInvoicePaid(
  supabase: SupabaseClient,
  businessId: string,
  invoiceId: string,
  invoiceTotal: number,
): Promise<{ amountPaid: number; status: string }> {
  const amountPaid = await collectedForInvoice(supabase, businessId, invoiceId);

  // A payment landing on a cancelled or draft invoice must not resurrect it.
  const { data: current, error: readError } = await supabase
    .from("invoices").select("status").eq("id", invoiceId).eq("business_id", businessId).maybeSingle();
  if (readError) throw new LedgerError(`Couldn't read the invoice status: ${readError.message}`);
  const currentStatus = (current as { status?: string } | null)?.status;
  const status = currentStatus && FROZEN_STATUSES.has(currentStatus)
    ? currentStatus
    : amountPaid >= Number(invoiceTotal) - PAID_TOLERANCE ? "paid" : "partial";

  const { error } = await supabase
    .from("invoices").update({ amount_paid: amountPaid, status }).eq("id", invoiceId).eq("business_id", businessId);
  if (error) throw new LedgerError(`Couldn't update the invoice balance: ${error.message}`);

  return { amountPaid, status };
}

/**
 * Roll a child's collection up into its progress-billed parent. Returns
 * `null` when the parent is missing, which is not an error — a child can
 * outlive a deleted parent.
 */
export async function recomputeParentPaid(
  supabase: SupabaseClient,
  businessId: string,
  parentId: string,
): Promise<{ amountPaid: number; status: string } | null> {
  const [
    { data: siblings, error: siblingsError },
    { data: parentDirects, error: parentDirectsError },
    { data: parentRow, error: parentRowError },
  ] = await Promise.all([
    supabase.from("invoices").select("amount_paid").eq("parent_invoice_id", parentId).eq("business_id", businessId),
    supabase.from("payments").select("amount").eq("invoice_id", parentId).eq("business_id", businessId),
    supabase.from("invoices").select("total, status").eq("id", parentId).eq("business_id", businessId).maybeSingle(),
  ]);
  if (siblingsError) throw new LedgerError(`Couldn't read sibling invoices: ${siblingsError.message}`);
  if (parentDirectsError) throw new LedgerError(`Couldn't read the parent's payments: ${parentDirectsError.message}`);
  if (parentRowError) throw new LedgerError(`Couldn't read the parent invoice: ${parentRowError.message}`);
  if (!parentRow) return null;

  const amountPaid = sumColumn(parentDirects, "amount") + sumColumn(siblings, "amount_paid");
  const parentTotal = Number((parentRow as { total: unknown }).total ?? 0);

  let status = (parentRow as { status: string }).status;
  if (!FROZEN_STATUSES.has(status)) {
    if (amountPaid >= parentTotal - PAID_TOLERANCE) status = "paid";
    else if (amountPaid > PAID_TOLERANCE) status = "partial";
  }

  const { error } = await supabase
    .from("invoices").update({ amount_paid: amountPaid, status }).eq("id", parentId).eq("business_id", businessId);
  if (error) throw new LedgerError(`Couldn't update the parent invoice balance: ${error.message}`);

  return { amountPaid, status };
}

export type SettleResult = {
  /** True when a balancing ledger row was written. */
  inserted: boolean;
  /** Amount of the balancing row; 0 when nothing was owed. */
  balancingAmount: number;
  /** What the invoice's `amount_paid` was set to. */
  amountPaid: number;
};

/**
 * Bring an invoice to fully-paid by writing the balancing ledger entry, then
 * setting `amount_paid`/`status` from what the ledger now says. Mirrors the
 * web/MCP `settleInvoiceToPaid`.
 *
 * Idempotent: calling it twice inserts nothing the second time, because the
 * first call left no outstanding balance — that is what makes a double-tap
 * of "paid" (or a retried mark-paid after a timeout that actually
 * succeeded) safe without a new database constraint.
 *
 * Throws if the invoice is missing or if any write fails. A failed balancing
 * insert must never be followed by a status write — that would recreate the
 * "UI says paid, ledger says otherwise" defect this replaces.
 */
export async function settleInvoiceToPaid(
  supabase: SupabaseClient,
  opts: { businessId: string; invoiceId: string; userId: string | undefined; date?: string },
): Promise<SettleResult> {
  const { businessId, invoiceId, userId } = opts;

  const { data: invoice, error: invoiceError } = await supabase
    .from("invoices").select("total").eq("id", invoiceId).eq("business_id", businessId).maybeSingle();
  if (invoiceError) throw new LedgerError(`Couldn't read the invoice: ${invoiceError.message}`);
  if (!invoice) throw new LedgerError("Invoice not found");

  const total = Number((invoice as { total: unknown }).total ?? 0);

  // Collected has two sources — direct payments and child-invoice
  // collections — and both must count, or a parent invoice gets a balancing
  // row for money its children already collected.
  const collected = await collectedForInvoice(supabase, businessId, invoiceId);
  const balance = Number((total - collected).toFixed(2));

  let inserted = false;
  if (balance > PAID_TOLERANCE) {
    const { error: insertError } = await supabase.from("payments").insert({
      invoice_id: invoiceId,
      business_id: businessId,
      user_id: userId,
      amount: balance,
      date: opts.date ?? new Date().toISOString().slice(0, 10),
      method: MARKED_PAID_METHOD,
    });
    // Unchecked here would flip the invoice to "paid" over an empty ledger —
    // the exact defect this function exists to close.
    if (insertError) throw new LedgerError(`Couldn't record the balancing payment: ${insertError.message}`);
    inserted = true;
  }

  const amountPaid = inserted ? collected + balance : collected;

  const { error: updateError } = await supabase
    .from("invoices").update({ amount_paid: amountPaid, status: "paid" }).eq("id", invoiceId).eq("business_id", businessId);
  if (updateError) throw new LedgerError(`Couldn't update the invoice balance: ${updateError.message}`);

  return { inserted, balancingAmount: inserted ? balance : 0, amountPaid };
}
