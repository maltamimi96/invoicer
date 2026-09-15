import type { LifecycleDb } from "./accounts";

export type ProjectionRunResult = {
  projected: number;
  failed: number;
  reviewRequired: number;
};

/** Best-effort exact projection for the evidence just committed by a server adapter. */
export async function projectPaymentNow(
  db: LifecycleDb,
  outboxId: string,
  workerId: string,
): Promise<"projected" | "pending"> {
  if (!outboxId || !workerId.trim()) return "pending";
  const { data, error } = await db.rpc("project_customer_lifecycle_payment_now", {
    p_outbox_id: outboxId,
    p_worker_id: workerId,
  }).single();
  if (error || !data?.payment_id) return "pending";
  return "projected";
}

/** Drain a bounded number of payment lifecycle effects using leased DB claims. */
export async function projectPendingPayments(
  db: LifecycleDb,
  workerId: string,
  limit = 25,
): Promise<ProjectionRunResult> {
  if (!workerId.trim()) throw new Error("Projection worker ID is required");
  const boundedLimit = Math.max(1, Math.min(50, Math.trunc(limit)));
  const result: ProjectionRunResult = { projected: 0, failed: 0, reviewRequired: 0 };

  for (let index = 0; index < boundedLimit; index++) {
    const { data: claim, error: claimError } = await db
      .rpc("claim_customer_lifecycle_projection", {
        p_worker_id: workerId,
        p_lease_seconds: 60,
      })
      .limit(1)
      .maybeSingle();
    if (claimError) throw new Error(claimError.message ?? "Could not claim payment projection");
    if (!claim?.id) break;

    const { data: projected, error: projectError } = await db
      .rpc("project_customer_lifecycle_payment", {
        p_outbox_id: claim.id,
        p_worker_id: workerId,
      })
      .single();
    if (!projectError && projected?.payment_id) {
      result.projected++;
      if (projected.review_required) result.reviewRequired++;
      continue;
    }

    const message = projectError?.message ?? "Payment projection returned no result";
    const { error: failError } = await db.rpc("fail_customer_lifecycle_projection", {
      p_outbox_id: claim.id,
      p_worker_id: workerId,
      p_error: message,
    });
    if (failError) throw new Error(failError.message ?? "Could not release failed payment projection");
    result.failed++;
    // Failed rows are immediately eligible for another claim. Stop this run so
    // one poison item cannot consume the entire bounded batch.
    break;
  }

  return result;
}
