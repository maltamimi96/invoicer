import type { LifecycleDb } from "./accounts";

export interface PromoteProspectInput {
  businessId: string;
  prospectId: string;
  promotionKey: string;
  actorUserId?: string | null;
  explicitLeadId?: string | null;
}

export type PromoteProspectResult =
  | { kind: "created" | "reused"; accountId: string; leadId: string }
  | { kind: "review_required"; reason: string };

/**
 * The only command that may mark a prospect converted.
 *
 * The RPC is the transaction boundary: it resolves account identity, resolves
 * opportunity idempotency, preserves provenance, and makes outreach
 * non-sendable before returning. Adapters must never reproduce these writes.
 */
export async function promoteProspectToLead(
  db: LifecycleDb,
  input: PromoteProspectInput,
): Promise<PromoteProspectResult> {
  const promotionKey = input.promotionKey.trim();
  if (!promotionKey) throw new Error("A stable promotion key is required");

  const { data, error } = await db.rpc("promote_prospect_to_lead", {
    p_business_id: input.businessId,
    p_prospect_id: input.prospectId,
    p_actor_id: input.actorUserId ?? null,
    p_operation_key: promotionKey,
    p_explicit_lead_id: input.explicitLeadId ?? null,
  }).single();

  if (error) {
    if (error.code === "PGRST116" || error.code === "P0002" || error.code === "42501") {
      throw new Error("Prospect not found or access denied");
    }
    throw new Error(error.message);
  }
  if (!data) throw new Error("Prospect promotion returned no result");
  if (data.review_required || (!data.customer_id && data.lead_id)) {
    return { kind: "review_required", reason: data.review_reason ?? "Account identity needs review" };
  }
  if (!data.lead_id || !data.customer_id) {
    throw new Error("Prospect promotion returned incomplete provenance");
  }
  return {
    kind: data.created_lead ? "created" : "reused",
    accountId: data.customer_id,
    leadId: data.lead_id,
  };
}
