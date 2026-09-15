/**
 * Compatibility adapters for older billing and provider call sites.
 *
 * Account resolution now has one implementation in lifecycle/accounts. New
 * code should use `ensureAccountForLead`; the old contact-named export remains
 * temporarily so existing senders can migrate without duplicating logic.
 */
import { ensureAccountForLead, type LifecycleDb } from "@/lib/lifecycle/accounts";

export interface LeadContactResult {
  customerId: string;
  created: boolean;
}
/** @deprecated Use ensureAccountForLead. */
export async function ensureContactForLead(
  db: LifecycleDb,
  businessId: string,
  leadId: string,
): Promise<LeadContactResult> {
  const result = await ensureAccountForLead(db, businessId, leadId);
  return { customerId: result.accountId, created: result.created };
}

/**
 * Legacy payment adapter only.
 *
 * This remains until payment writers move to recordCommittedPayment. It must
 * never be called by an interactive conversion or work-order action because
 * it does not itself prove payment evidence. Unlike the old implementation it
 * never closes every open lead for an account; exact lead closure belongs to
 * the payment projector and invoice.lead_id provenance.
 */
export async function markContactAsClient(
  db: LifecycleDb,
  businessId: string,
  customerId: string | null | undefined,
): Promise<boolean> {
  if (!customerId) return false;
  try {
    const { data } = await db.from("customers")
      .update({ lifecycle_stage: "client" })
      .eq("id", customerId)
      .eq("business_id", businessId)
      .eq("lifecycle_stage", "lead")
      .select("id");
    return Array.isArray(data) && data.length > 0;
  } catch (error) {
    console.error("[lifecycle] legacy payment projection failed", error instanceof Error ? error.message : error);
    return false;
  }
}

/** The earliest lead linked to this account, for provenance display only. */
export async function leadForContact(
  db: LifecycleDb,
  businessId: string,
  customerId: string,
): Promise<{ id: string; status: string } | null> {
  const { data } = await db.from("leads")
    .select("id, status")
    .eq("business_id", businessId)
    .eq("customer_id", customerId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return data ?? null;
}
