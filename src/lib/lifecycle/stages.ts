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

export function assertCallerMaySetLeadStage(stage: LifecycleLeadStage): void {
  if (stage === "won") {
    throw new Error("A lead becomes Won only after an attributed successful payment");
  }
}

export async function setLeadStage(
  db: LifecycleDb,
  businessId: string,
  leadId: string,
  stage: Exclude<LifecycleLeadStage, "won">,
): Promise<void> {
  const { data, error } = await db.rpc("set_lead_stage", {
    p_business_id: businessId,
    p_lead_id: leadId,
    p_stage: stage,
  });
  if (error) throw new Error(error.message);
  if (data === false) throw new Error("Lead not found or stage transition denied");
}
