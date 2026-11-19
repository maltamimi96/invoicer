// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export const LINKED_PROSPECT_DELETE_MESSAGE =
  "This lead is linked to a converted prospect and cannot be deleted. Keep the lead to preserve the conversion history.";
export const INBOUND_LEAD_DELETE_MESSAGE =
  "This lead came from a tracked enquiry and cannot be deleted. Keep the lead to preserve its enquiry and correction history.";

export function leadDeletionProtectionMessage(
  lead: { source_connection_id?: string | null },
  linkedToProspect: boolean,
): string | null {
  if (lead.source_connection_id) return INBOUND_LEAD_DELETE_MESSAGE;
  if (linkedToProspect) return LINKED_PROSPECT_DELETE_MESSAGE;
  return null;
}

/**
 * Give callers a useful refusal before the database trigger enforces the same
 * invariant. The trigger remains the final boundary for direct database writes.
 */
export async function deleteLeadRecord(db: Db, businessId: string, leadId: string): Promise<void> {
  const { data: lead, error: leadError } = await db
    .from("leads")
    .select("id, source_connection_id")
    .eq("id", leadId)
    .eq("business_id", businessId)
    .maybeSingle();
  if (leadError) throw new Error("Lead deletion could not be checked.");
  if (!lead) throw new Error("Lead not found or unavailable.");
  if (
    lead.id !== leadId
    || !(lead.source_connection_id === null || (typeof lead.source_connection_id === "string" && lead.source_connection_id.length > 0))
  ) throw new Error("Lead deletion could not be checked.");
  if (lead.source_connection_id) throw new Error(INBOUND_LEAD_DELETE_MESSAGE);

  const { data: linked, error: lookupError } = await db
    .from("prospects")
    .select("id")
    .eq("business_id", businessId)
    .eq("lead_id", leadId)
    .limit(1)
    .maybeSingle();
  if (lookupError) throw new Error("Lead deletion could not be checked.");
  if (linked) throw new Error(LINKED_PROSPECT_DELETE_MESSAGE);

  const { data, error } = await db
    .from("leads")
    .delete()
    .eq("id", leadId)
    .eq("business_id", businessId)
    .select("id")
    .maybeSingle();
  if (error) throw new Error("Lead could not be deleted.");
  if (!data || data.id !== leadId) throw new Error("Lead not found or unavailable.");
}
