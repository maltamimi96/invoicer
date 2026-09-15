import type { Lead } from "@/types/database";

// Supabase clients are deliberately injected so web actions, MCP adapters,
// background jobs and tests all use the same account-resolution boundary.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LifecycleDb = any;

type LeadForAccount = Pick<
  Lead,
  "id" | "user_id" | "name" | "email" | "phone" | "address" | "suburb" | "customer_id" | "source"
>;

export interface AccountForLeadResult {
  accountId: string;
  created: boolean;
  resolution: "linked" | "matched" | "created";
}

const LEAD_ACCOUNT_COLUMNS = [
  "id", "user_id", "name", "email", "phone", "address", "suburb", "customer_id", "source",
].join(", ");

const table = (db: LifecycleDb, name: string) => db.from(name);

async function fillAccountGaps(
  db: LifecycleDb,
  businessId: string,
  accountId: string,
  lead: LeadForAccount,
): Promise<void> {
  const { data: account, error } = await table(db, "customers")
    .select("email, phone, address, city")
    .eq("id", accountId)
    .eq("business_id", businessId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!account) throw new Error("Linked account not found");

  const blank = (value: unknown) => value == null || String(value).trim() === "";
  const patch: Record<string, string> = {};
  if (blank(account.email) && !blank(lead.email)) patch.email = String(lead.email).trim();
  if (blank(account.phone) && !blank(lead.phone)) patch.phone = String(lead.phone).trim();
  if (blank(account.address) && !blank(lead.address)) patch.address = String(lead.address).trim();
  if (blank(account.city) && !blank(lead.suburb)) patch.city = String(lead.suburb).trim();
  if (Object.keys(patch).length === 0) return;

  const { error: updateError } = await table(db, "customers")
    .update(patch)
    .eq("id", accountId)
    .eq("business_id", businessId);
  if (updateError) throw new Error(updateError.message);
}

/**
 * Resolve the account shell used by documents for one lead.
 *
 * This command intentionally does not choose/reuse a lead and does not change
 * sales stage. Account identity and opportunity identity are separate. The
 * database RPC owns matching, ambiguity handling and concurrency safety.
 */
export async function ensureAccountForLead(
  db: LifecycleDb,
  businessId: string,
  leadId: string,
  actorUserId?: string | null,
): Promise<AccountForLeadResult> {
  const { data: leadRow, error: leadError } = await table(db, "leads")
    .select(LEAD_ACCOUNT_COLUMNS)
    .eq("id", leadId)
    .eq("business_id", businessId)
    .maybeSingle();
  if (leadError) throw new Error(leadError.message);
  if (!leadRow) throw new Error("Lead not found");
  const lead = leadRow as LeadForAccount;

  if (lead.customer_id) {
    await fillAccountGaps(db, businessId, lead.customer_id, lead);
    return { accountId: lead.customer_id, created: false, resolution: "linked" };
  }

  const { data, error } = await db.rpc("ensure_account_for_lead", {
    p_business_id: businessId,
    p_lead_id: leadId,
    p_actor_id: actorUserId ?? null,
  }).single();
  if (error) throw new Error(error.message);
  if (data?.resolution === "review_required") {
    throw new Error("Account identity needs review before documents can be created");
  }
  if (!data?.customer_id) throw new Error("Could not resolve an account for this lead");

  return {
    accountId: data.customer_id,
    created: Boolean(data.created),
    resolution: data.created ? "created" : "matched",
  };
}
