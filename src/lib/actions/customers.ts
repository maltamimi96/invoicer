"use server";

import { revalidatePath, revalidateTag, unstable_cache } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getActiveBizId } from "@/lib/active-business";
import { dispatchWebhook } from "@/lib/webhooks";
import { emitAutomationEvent } from "@/lib/automations/emit";
import type { Customer } from "@/types/database";
import { createLeadAccount } from "@/lib/lifecycle/accounts";

import { getUser } from "@/lib/auth";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tbl = (sb: Awaited<ReturnType<typeof createClient>>, name: string) => (sb as any).from(name);

/**
 * @param includeArchived  include archived rows (the list's tabs filter them)
 * @param stage            'client' for the Clients list; omit for pickers,
 *                         which must still offer contacts created from a lead
 *                         so an existing quote can be reassigned to them.
 */
async function getCustomers(
  includeArchived = false,
  stage?: "client" | "lead",
): Promise<Customer[]> {
  const supabase = await createClient();
  const user = await getUser();

  const businessId = await getActiveBizId(supabase, user.id);

  return unstable_cache(
    async () => {
      // Bounded: this getter feeds list pages and pickers — an unbounded
      // select was shipping every customer row (all columns) into the RSC
      // payload on every consumer page. 1000 covers realistic tenants; a
      // paginated getter is the follow-up if someone outgrows it.
      let query = tbl(supabase, "customers").select("*").eq("business_id", businessId).order("name").limit(1000);
      // A lead you have quoted has a contact row but is not a client until
      // they pay; the Clients list would otherwise show them twice over.
      if (stage) query = query.eq("lifecycle_stage", stage);
      if (!includeArchived) query = query.eq("archived", false);
      const { data, error } = await query;
      if (error) throw error;
      return data as Customer[];
    },
    // `stage` MUST be in the key: the Clients list asks for clients only and
    // the pickers ask for everyone, so sharing one entry would let whichever
    // ran first serve the other the wrong set.
    [`customers-${businessId}-${includeArchived}-${stage ?? "all"}`],
    { tags: [`customers-${businessId}`], revalidate: 30 }
  )();
}

/** Customer-directory boundary: unpaid account shells are always excluded. */
export async function listCustomers(includeArchived = false): Promise<Customer[]> {
  return getCustomers(includeArchived, "client");
}

/**
 * Document/work boundary: includes account shells for unpaid leads. Consumers
 * must label these as accounts/leads rather than customers.
 */
export async function listOperationalAccounts(includeArchived = false): Promise<Customer[]> {
  return getCustomers(includeArchived);
}

async function getCustomer(id: string): Promise<Customer> {
  const supabase = await createClient();
  const user = await getUser();

  const businessId = await getActiveBizId(supabase, user.id);

  const { data, error } = await tbl(supabase, "customers")
    .select("*")
    .eq("id", id)
    .eq("business_id", businessId)
    .single();
  if (error) throw error;
  return data as Customer;
}

export async function getCustomerOnly(id: string): Promise<Customer> {
  const supabase = await createClient();
  const user = await getUser();
  const businessId = await getActiveBizId(supabase, user.id);
  const { data, error } = await tbl(supabase, "customers")
    .select("*")
    .eq("id", id)
    .eq("business_id", businessId)
    .eq("lifecycle_stage", "client")
    .single();
  if (error) throw error;
  return data as Customer;
}

/** Explicit detail lookup for billing/workflow account shells. */
export async function getOperationalAccount(id: string): Promise<Customer> {
  return getCustomer(id);
}

/**
 * `lifecycle_stage` is part of the input on purpose.
 *
 * The column defaults to 'client', and the one caller that must NOT take that
 * default — quoting a lead — was silently getting it. See ensureCustomerForLead.
 */
type CreateCustomerInput =
  Omit<Customer, "lifecycle_stage" | "customer_since" | "first_payment_id" | "id" | "created_at" | "updated_at" | "user_id" | "business_id" | "account_type" | "website" | "secondary_phone" | "contact_role" | "preferred_contact" | "state" | "allowed_payment_methods" | "stripe_customer_id" | "stripe_payment_method_id" | "stripe_pm_brand" | "stripe_pm_last4" | "stripe_pm_exp" | "autopay_enabled">
  & Partial<Pick<Customer, "account_type" | "website" | "secondary_phone" | "contact_role" | "preferred_contact" | "state" | "allowed_payment_methods">>
  & { operation_id: string };

export async function createCustomer(payload: CreateCustomerInput): Promise<Customer & { lead_id: string }> {
  const supabase = await createClient();
  const user = await getUser();

  const businessId = await getActiveBizId(supabase, user.id);

  const created = await createLeadAccount(supabase, {
    businessId,
    actorUserId: user.id,
    operationKey: payload.operation_id,
    name: payload.name,
    email: payload.email,
    phone: payload.phone,
    address: payload.address,
    city: payload.city,
    postcode: payload.postcode,
    country: payload.country,
    company: payload.company,
    taxNumber: payload.tax_number,
    notes: payload.notes,
  });
  const safePatch = {
    account_type: payload.account_type,
    website: payload.website,
    secondary_phone: payload.secondary_phone,
    contact_role: payload.contact_role,
    preferred_contact: payload.preferred_contact,
    state: payload.state,
    allowed_payment_methods: payload.allowed_payment_methods,
    custom_fields: payload.custom_fields,
  };
  const { data, error } = await tbl(supabase, "customers")
    .update(Object.fromEntries(Object.entries(safePatch).filter(([, value]) => value !== undefined)))
    .eq("id", created.accountId)
    .eq("business_id", businessId)
    .select()
    .single();
  if (error) throw error;
  revalidateTag(`customers-${businessId}`, {});
  revalidatePath("/customers");
  dispatchWebhook(businessId, "lead.created", { ...data, id: created.leadId, account_id: data.id });
  // Awaited, unlike dispatchWebhook above: an automation that never queues is
  // an email the client never gets, with nothing to show it went missing.
  // emitAutomationEvent swallows its own errors, so this can't fail the create.
  await emitAutomationEvent(supabase, businessId, "lead.created", "lead", created.leadId);
  return { ...(data as Customer), lead_id: created.leadId };
}

export async function updateCustomer(id: string, payload: Partial<Customer>): Promise<Customer> {
  const supabase = await createClient();
  const user = await getUser();

  const businessId = await getActiveBizId(supabase, user.id);

  const { lifecycle_stage: requestedStage, ...safePayload } = payload;
  if (requestedStage !== undefined) throw new Error("Customer lifecycle stage is projected from payment evidence");
  const { data, error } = await tbl(supabase, "customers")
    .update(safePayload)
    .eq("id", id)
    .eq("business_id", businessId)
    .select()
    .single();
  if (error) throw error;
  revalidateTag(`customers-${businessId}`, {});
  revalidatePath("/customers");
  revalidatePath(`/customers/${id}`);
  dispatchWebhook(businessId, "customer.updated", data);
  return data as Customer;
}

export async function deleteCustomer(id: string): Promise<void> {
  const supabase = await createClient();
  const user = await getUser();

  const businessId = await getActiveBizId(supabase, user.id);

  const { error } = await tbl(supabase, "customers")
    .delete()
    .eq("id", id)
    .eq("business_id", businessId);
  if (error) throw error;
  revalidateTag(`customers-${businessId}`, {});
  revalidatePath("/customers");
}

/**
 * Bulk action for the multi-select toolbar. Defaults to soft-delete
 * (archive) so historical invoice / quote / work-order links keep their
 * customer name; pass mode="hard" to actually drop the rows.
 */
export async function bulkArchiveCustomers(
  ids: string[],
  mode: "archive" | "hard" = "archive",
): Promise<{ ok: number }> {
  if (!ids.length) return { ok: 0 };
  const supabase = await createClient();
  const user = await getUser();
  const businessId = await getActiveBizId(supabase, user.id);

  if (mode === "hard") {
    const { error } = await tbl(supabase, "customers")
      .delete()
      .in("id", ids)
      .eq("business_id", businessId);
    if (error) throw error;
  } else {
    const { error } = await tbl(supabase, "customers")
      .update({ archived: true })
      .in("id", ids)
      .eq("business_id", businessId);
    if (error) throw error;
  }
  revalidateTag(`customers-${businessId}`, {});
  revalidatePath("/customers");
  return { ok: ids.length };
}

/**
 * Returns aggregate stats per customer: invoice count, total billed,
 * total paid, outstanding. Cheap enough to fetch all rows for the
 * business and group client-side; we already do that elsewhere.
 */
export async function getCustomerStats(): Promise<Record<string, {
  invoice_count: number;
  total_billed: number;
  total_paid: number;
  outstanding: number;
}>> {
  const supabase = await createClient();
  const user = await getUser();
  const businessId = await getActiveBizId(supabase, user.id);

  const { data: invoices, error } = await tbl(supabase, "invoices")
    .select("customer_id, total, amount_paid, status")
    .eq("business_id", businessId);
  if (error) throw error;

  const stats: Record<string, { invoice_count: number; total_billed: number; total_paid: number; outstanding: number }> = {};
  for (const inv of (invoices ?? []) as Array<{
    customer_id: string | null; total: number; amount_paid: number; status: string;
  }>) {
    if (!inv.customer_id) continue;
    const s = stats[inv.customer_id] ??= { invoice_count: 0, total_billed: 0, total_paid: 0, outstanding: 0 };
    s.invoice_count += 1;
    s.total_billed  += Number(inv.total ?? 0);
    s.total_paid    += Number(inv.amount_paid ?? 0);
    if (inv.status !== "cancelled" && inv.status !== "draft") {
      s.outstanding += Math.max(0, Number(inv.total ?? 0) - Number(inv.amount_paid ?? 0));
    }
  }
  return stats;
}

export async function bulkImportCustomers(
  rows: Array<Omit<Customer, "id" | "customer_since" | "first_payment_id" | "created_at" | "updated_at" | "user_id" | "business_id" | "archived" | "allowed_payment_methods" | "stripe_customer_id" | "stripe_payment_method_id" | "stripe_pm_brand" | "stripe_pm_last4" | "stripe_pm_exp" | "autopay_enabled"> & { operation_id: string }>
): Promise<{ imported: number; errors: string[] }> {
  const supabase = await createClient();
  const user = await getUser();

  const businessId = await getActiveBizId(supabase, user.id);
  const errors: string[] = [];
  let imported = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.name?.trim()) {
      errors.push(`Row ${i + 1}: name is required`);
      continue;
    }
    try {
      await createLeadAccount(supabase, {
        businessId,
        actorUserId: user.id,
        operationKey: row.operation_id,
        name: row.name,
        email: row.email,
        phone: row.phone,
        address: row.address,
        city: row.city,
        postcode: row.postcode,
        country: row.country,
        company: row.company,
        taxNumber: row.tax_number,
        notes: row.notes,
      });
      imported++;
    } catch (error) {
      errors.push(`Row ${i + 1}: ${error instanceof Error ? error.message : "could not create lead account"}`);
    }
  }

  revalidateTag(`customers-${businessId}`, {});
  revalidatePath("/customers");
  return { imported, errors };
}
