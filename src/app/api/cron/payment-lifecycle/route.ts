import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";

import { requireCron } from "@/lib/cron-auth";
import {
  beginLifecycleEffectRun,
  finishLifecycleEffectRun,
  lifecycleHealthIsAlertable,
  processLifecycleEffects,
  readLifecycleHealth,
} from "@/lib/lifecycle/effects";
import { projectPendingPayments } from "@/lib/lifecycle/projector";
import { evaluateLifecycleRollout, processLifecycleOpsAlerts } from "@/lib/lifecycle/rollout";
import { paymentLifecycleWorkersEnabled } from "@/lib/lifecycle/payment-lifecycle-worker-policy";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const denied = requireCron(request);
  if (denied) return denied;
  if (!paymentLifecycleWorkersEnabled(process.env.PAYMENT_LIFECYCLE_WORKERS_ENABLED)) {
    console.error("[cron.payment-lifecycle] PAYMENT_LIFECYCLE_WORKERS_ENABLED is not true — refusing to run");
    return NextResponse.json({ ok: false, error: "Payment lifecycle workers are disabled" }, { status: 503 });
  }

  const db = createAdminClient();
  const runId = `payment-lifecycle:${randomUUID()}`;
  let runToken: string | null = null;
  try {
    runToken = await beginLifecycleEffectRun(db, runId);
    const projection = await projectPendingPayments(db, runId, 25);
    const effects = await processLifecycleEffects(db, runId, 25);
    // Reconcile accepted evidence before evaluating queue/SLO health. Ordinary
    // pending work is backlog, not a failed or mismatching lifecycle outcome.
    const rollout = await evaluateLifecycleRollout(db);
    const alerts = await processLifecycleOpsAlerts(db, runId, 5);
    await finishLifecycleEffectRun(db, runId, runToken, null);
    runToken = null;
    const health = await readLifecycleHealth(db);
    const alertable = rollout.auto_paused || projection.failed > 0 || effects.deadLettered > 0
      || alerts.retried > 0 || alerts.deadLettered > 0 || lifecycleHealthIsAlertable(health);
    if (projection.projected > 0) {
      revalidatePath("/dashboard");
      revalidatePath("/invoices");
      revalidatePath("/customers");
      revalidatePath("/leads");
    }
    const metrics = health.reduce((summary, row) => ({
      ready: summary.ready + Number(row.ready_count || 0),
      processing: summary.processing + Number(row.processing_count || 0),
      deadLetter: summary.deadLetter + Number(row.dead_letter_count || 0),
      expiredLeases: summary.expiredLeases + Number(row.expired_lease_count || 0)
        + Number(row.projection_expired_lease_count || 0),
      staleExpiredLeases: summary.staleExpiredLeases + Number(row.stale_expired_lease_count || 0)
        + Number(row.projection_stale_expired_lease_count || 0),
      projectionBacklog: summary.projectionBacklog + Number(row.projection_backlog_count || 0),
      maxEffectLagSeconds: Math.max(summary.maxEffectLagSeconds, Number(row.lag_seconds || 0)),
      maxProjectionLagSeconds: Math.max(summary.maxProjectionLagSeconds, Number(row.projection_lag_seconds || 0)),
      missedRuns: summary.missedRuns + (row.missed_run ? 1 : 0),
      schedulerMissedRuns: summary.schedulerMissedRuns + (row.scheduler_missed_run ? 1 : 0),
    }), { ready: 0, processing: 0, deadLetter: 0, expiredLeases: 0, projectionBacklog: 0,
      maxEffectLagSeconds: 0, maxProjectionLagSeconds: 0, missedRuns: 0, schedulerMissedRuns: 0,
      staleExpiredLeases: 0 });
    if (alertable) console.error("[cron.payment-lifecycle] alertable worker health", {
      rollout, projection, effects, alerts, metrics,
    });
    return NextResponse.json(
      { ok: !alertable, rollout, projection, effects, alerts, metrics },
      { status: alertable ? 500 : 200 },
    );
  } catch (error) {
    if (runToken) {
      try {
        await finishLifecycleEffectRun(
          db, runId, runToken, error instanceof Error ? error.message : String(error),
        );
      } catch (heartbeatError) {
        console.error("[cron.payment-lifecycle] failed to record worker failure", heartbeatError);
      }
    }
    console.error("[cron.payment-lifecycle] worker run failed", error);
    return NextResponse.json({ ok: false, error: "Payment lifecycle worker failed" }, { status: 500 });
  }
}
