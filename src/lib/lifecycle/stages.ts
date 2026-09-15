import type { LifecycleDb } from "./accounts";

export type LifecycleLeadStage =
  | "new"
  | "contacted"
  | "engaged"
  | "qualified"
  | "quoted"
  | "proposal_sent"
  | "awaiting_payment"
  | "won"
  | "lost"
  | "disqualified";

export function assertCallerMaySetLeadStage(
  stage: LifecycleLeadStage,
): asserts stage is Exclude<LifecycleLeadStage, "won"> {
  if (stage === "won") {
    throw new Error("A lead becomes Won only after an attributed successful payment");
  }
}

export async function setLeadStage(
  db: LifecycleDb,
  businessId: string,
  leadId: string,
  stage: Exclude<LifecycleLeadStage, "won">,
  actorUserId?: string | null,
): Promise<void> {
  const args: Record<string, string | null> = {
    p_business_id: businessId,
    p_lead_id: leadId,
    p_stage: stage,
  };
  if (actorUserId !== undefined) args.p_actor_id = actorUserId;
  const { data, error } = await db.rpc("set_lead_stage", args);
  if (error) throw new Error(error.message);
  if (data === false) throw new Error("Lead not found or stage transition denied");
}
