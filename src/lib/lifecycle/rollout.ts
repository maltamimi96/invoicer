import type { LifecycleDb } from "./accounts";

export type LifecycleRolloutState = {
  version: number;
  cohort_target: number;
  writer_cutover_enabled: boolean;
  read_cutover_enabled: boolean;
  auto_paused: boolean;
  pause_reason: string | null;
  acceptance_p95_ms: number | null;
  acceptance_p99_ms: number | null;
  projection_p95_ms: number | null;
  projection_p99_ms: number | null;
  projection_within_10s_pct: number | null;
  rolling_error_pct: number | null;
  rolling_sample_count: number;
};

export type LifecycleOpsAlert = {
  id: string;
  alert_key: string;
  alert_type: string;
  severity: "warning" | "critical";
  payload: Record<string, unknown>;
  claim_token: string;
};

export async function evaluateLifecycleRollout(db: LifecycleDb): Promise<LifecycleRolloutState> {
  const { data, error } = await db.rpc("evaluate_customer_lifecycle_rollout_health").single();
  if (error || !data) throw new Error(error?.message ?? "Could not evaluate lifecycle rollout");
  return data as LifecycleRolloutState;
}

export async function getLifecycleRolloutForBusiness(db: LifecycleDb, businessId: string): Promise<{
  version: number; cohort_rank: number | null; in_cohort: boolean;
  writer_enabled: boolean; read_enabled: boolean; auto_paused: boolean;
}> {
  const { data, error } = await db.rpc("get_customer_lifecycle_rollout_business", {
    p_business_id: businessId,
  }).single();
  if (error || !data) throw new Error(error?.message ?? "Could not resolve business lifecycle rollout");
  return data;
}

export async function recordLifecycleRolloutObservation(
  db: LifecycleDb,
  input: {
    operationKey: string; businessId: string; acceptanceMs: number; projectionMs?: number | null;
    succeeded: boolean; mismatchKind?: string | null; isOrganic?: boolean; occurredAt: string;
  },
): Promise<"created" | "reused"> {
  const { data, error } = await db.rpc("record_customer_lifecycle_rollout_observation", {
    p_operation_key: input.operationKey,
    p_business_id: input.businessId,
    p_acceptance_ms: Math.max(0, Math.trunc(input.acceptanceMs)),
    p_projection_ms: input.projectionMs == null ? null : Math.max(0, Math.trunc(input.projectionMs)),
    p_succeeded: input.succeeded,
    p_mismatch_kind: input.mismatchKind ?? null,
    p_is_organic: input.isOrganic ?? true,
    p_occurred_at: input.occurredAt,
  });
  if (error) throw new Error(error.message ?? "Could not record lifecycle rollout observation");
  return data === true ? "reused" : "created";
}

async function deliverAlertToMonitoring(alert: LifecycleOpsAlert): Promise<void> {
  if (!process.env.SENTRY_DSN) throw new Error("Lifecycle alert sink is not configured");
  const Sentry = await import("@sentry/nextjs");
  const eventId = Sentry.captureMessage("Kirei lifecycle rollout requires operator attention", {
    level: alert.severity === "critical" ? "fatal" : "warning",
    tags: { alert_type: alert.alert_type, alert_key: alert.alert_key },
    extra: { lifecycle_alert: alert.payload },
  });
  if (!eventId || !(await Sentry.flush(5_000))) throw new Error("Lifecycle alert handoff was not acknowledged");
}

export async function processLifecycleOpsAlerts(
  db: LifecycleDb,
  workerId: string,
  limit = 10,
  deliver: (alert: LifecycleOpsAlert) => Promise<void> = deliverAlertToMonitoring,
): Promise<{ claimed: number; delivered: number; retried: number; deadLettered: number }> {
  const boundedLimit = Math.max(1, Math.min(25, Math.trunc(limit)));
  const { data, error } = await db.rpc("claim_customer_lifecycle_ops_alerts", {
    p_worker_id: workerId,
    p_limit: boundedLimit,
    p_lease_seconds: 60,
  });
  if (error) throw new Error(error.message ?? "Could not claim lifecycle alerts");
  const alerts = (data ?? []) as LifecycleOpsAlert[];
  const result = { claimed: alerts.length, delivered: 0, retried: 0, deadLettered: 0 };

  for (const alert of alerts) {
    if (!alert.id || !alert.claim_token || !alert.alert_key) throw new Error("Lifecycle alert claim is incomplete");
    try {
      await deliver(alert);
      const { data: completed, error: completeError } = await db.rpc("complete_customer_lifecycle_ops_alert", {
        p_alert_id: alert.id, p_worker_id: workerId, p_claim_token: alert.claim_token,
      });
      if (completeError || completed !== true) throw new Error(completeError?.message ?? "Lifecycle alert lease was lost");
      result.delivered++;
    } catch (cause) {
      const { data: failed, error: failError } = await db.rpc("fail_customer_lifecycle_ops_alert", {
        p_alert_id: alert.id,
        p_worker_id: workerId,
        p_claim_token: alert.claim_token,
        p_error: cause instanceof Error ? cause.message : "Lifecycle alert delivery failed",
        p_retry_after_seconds: null,
      });
      if (failError) throw new Error(failError.message ?? "Could not release failed lifecycle alert");
      const failure = Array.isArray(failed) ? failed[0] : failed;
      if (failure?.status === "dead_letter") result.deadLettered++;
      else result.retried++;
    }
  }
  return result;
}
