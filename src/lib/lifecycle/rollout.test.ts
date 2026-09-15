import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  evaluateLifecycleRollout,
  getLifecycleRolloutForBusiness,
  processLifecycleOpsAlerts,
  recordLifecycleRolloutObservation,
} from "./rollout";

describe("lifecycle rollout operations", () => {
  it("evaluates the durable SLO state", async () => {
    const single = vi.fn().mockResolvedValue({ data: { version: 2, cohort_target: 1, auto_paused: false }, error: null });
    const rpc = vi.fn(() => ({ single }));
    await expect(evaluateLifecycleRollout({ rpc })).resolves.toMatchObject({ version: 2, cohort_target: 1 });
    expect(rpc).toHaveBeenCalledWith("evaluate_customer_lifecycle_rollout_health");
  });

  it("uses the authoritative per-business cohort decision", async () => {
    const single = vi.fn().mockResolvedValue({ data: { version: 3, cohort_rank: 1,
      in_cohort: true, writer_enabled: true, read_enabled: false, auto_paused: false }, error: null });
    const rpc = vi.fn(() => ({ single }));
    await expect(getLifecycleRolloutForBusiness({ rpc }, "business-1")).resolves.toMatchObject({
      writer_enabled: true, read_enabled: false,
    });
  });

  it("records a stable rolling SLO observation", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: false, error: null });
    await expect(recordLifecycleRolloutObservation({ rpc }, {
      operationKey: "11111111-1111-4111-8111-111111111111",
      businessId: "business-1", acceptanceMs: 12.9, projectionMs: 44.2,
      succeeded: true, occurredAt: "2026-09-16T00:00:00Z",
    })).resolves.toBe("created");
    expect(rpc).toHaveBeenCalledWith("record_customer_lifecycle_rollout_observation", {
      p_operation_key: "11111111-1111-4111-8111-111111111111",
      p_business_id: "business-1", p_acceptance_ms: 12, p_projection_ms: 44,
      p_succeeded: true, p_mismatch_kind: null, p_is_organic: true,
      p_occurred_at: "2026-09-16T00:00:00Z",
    });
  });

  it("records organic timings from each web payment ingestion path", () => {
    for (const path of [
      "src/lib/stripe-payments.ts", "src/lib/revolut-payments.ts", "src/lib/actions/invoices.ts",
    ]) {
      const text = readFileSync(resolve(process.cwd(), path), "utf8");
      expect(text).toContain("getLifecycleRolloutForBusiness");
      expect(text).toContain("recordLifecycleRolloutObservation");
      expect(text).toContain("projectionMs");
    }
  });

  it("hands off an alert before fenced completion", async () => {
    const alert = { id: "alert-1", alert_key: "pause:1", alert_type: "auto_pause",
      severity: "critical" as const, payload: { reason: "queue" }, claim_token: "token-1" };
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [alert], error: null })
      .mockResolvedValueOnce({ data: true, error: null });
    const deliver = vi.fn().mockResolvedValue(undefined);
    await expect(processLifecycleOpsAlerts({ rpc }, "worker-1", 10, deliver)).resolves.toEqual({
      claimed: 1, delivered: 1, retried: 0, deadLettered: 0,
    });
    expect(deliver).toHaveBeenCalledWith(alert);
    expect(rpc).toHaveBeenNthCalledWith(2, "complete_customer_lifecycle_ops_alert", {
      p_alert_id: "alert-1", p_worker_id: "worker-1", p_claim_token: "token-1",
    });
  });

  it("retries an unacknowledged alert without losing it", async () => {
    const alert = { id: "alert-1", alert_key: "pause:1", alert_type: "auto_pause",
      severity: "critical" as const, payload: {}, claim_token: "token-1" };
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [alert], error: null })
      .mockResolvedValueOnce({ data: [{ status: "retry" }], error: null });
    const result = await processLifecycleOpsAlerts(
      { rpc }, "worker-1", 10, vi.fn().mockRejectedValue(new Error("sink down")),
    );
    expect(result).toEqual({ claimed: 1, delivered: 0, retried: 1, deadLettered: 0 });
  });
});
