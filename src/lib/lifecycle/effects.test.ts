import { describe, expect, it, vi } from "vitest";

import {
  beginLifecycleEffectRun,
  finishLifecycleEffectRun,
  lifecycleHealthIsAlertable,
  processLifecycleEffects,
} from "./effects";

const claim = {
  id: "effect-1",
  business_id: "business-1",
  effect_key: "invoice_webhook:payment-1",
  effect_type: "invoice_webhook" as const,
  payment_id: "payment-1",
  customer_id: "customer-1",
  invoice_id: "invoice-1",
  claim_token: "claim-token-1",
  payload: {
    payment: { amount: 25, effective_at: "2026-09-15T00:00:00Z" },
    invoice: { number: "INV-1", total: 50, amount_paid: 25 },
    customer: { name: "Ada", email: "ada@example.test" },
  },
};

describe("processLifecycleEffects", () => {
  it("records a fenced scheduler heartbeat", async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: "run-token-1", error: null })
      .mockResolvedValueOnce({ data: true, error: null });
    await expect(beginLifecycleEffectRun({ rpc }, "worker-1")).resolves.toBe("run-token-1");
    await expect(finishLifecycleEffectRun({ rpc }, "worker-1", "run-token-1", null)).resolves.toBeUndefined();
    expect(rpc).toHaveBeenNthCalledWith(2, "finish_customer_lifecycle_effect_run", {
      p_worker_id: "worker-1", p_run_token: "run-token-1", p_error: null,
    });
  });

  it("uses a bounded claim and fenced completion after delivery", async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [claim], error: null })
      .mockResolvedValueOnce({ data: true, error: null });
    const webhook = vi.fn().mockResolvedValue(undefined);

    await expect(processLifecycleEffects({ rpc }, "worker-1", 500, {
      receipt: vi.fn(), webhook,
    })).resolves.toEqual({ claimed: 1, delivered: 1, retried: 0, deadLettered: 0 });

    expect(rpc).toHaveBeenNthCalledWith(1, "claim_customer_lifecycle_effects", {
      p_worker_id: "worker-1", p_limit: 50, p_lease_seconds: 60,
    });
    expect(webhook).toHaveBeenCalledWith(claim, "invoice.updated", claim.payload.invoice);
    expect(rpc).toHaveBeenNthCalledWith(2, "complete_customer_lifecycle_effect", {
      p_effect_id: claim.id, p_worker_id: "worker-1", p_claim_token: claim.claim_token,
    });
  });

  it("releases a failed effect for retry without acknowledging delivery", async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [claim], error: null })
      .mockResolvedValueOnce({ data: [{ status: "retry" }], error: null });

    await expect(processLifecycleEffects({ rpc }, "worker-1", 10, {
      receipt: vi.fn(), webhook: vi.fn().mockRejectedValue(new Error("endpoint unavailable")),
    })).resolves.toEqual({ claimed: 1, delivered: 0, retried: 1, deadLettered: 0 });

    expect(rpc).toHaveBeenNthCalledWith(2, "fail_customer_lifecycle_effect", {
      p_effect_id: claim.id,
      p_worker_id: "worker-1",
      p_claim_token: claim.claim_token,
      p_error: "endpoint unavailable",
      p_retry_after_seconds: null,
    });
  });

  it("restores payment.received through the durable effect path", async () => {
    const paymentClaim = { ...claim, effect_type: "payment_webhook" as const,
      effect_key: "payment_webhook:payment-1" };
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [paymentClaim], error: null })
      .mockResolvedValueOnce({ data: true, error: null });
    const webhook = vi.fn().mockResolvedValue(undefined);
    await processLifecycleEffects({ rpc }, "worker-1", 10, { receipt: vi.fn(), webhook });
    expect(webhook).toHaveBeenCalledWith(paymentClaim, "payment.received", {
      invoice_id: "invoice-1", customer_id: "customer-1",
      amount: 25, effective_at: "2026-09-15T00:00:00Z",
    });
  });

  it("reports dead letters as alertable failures", async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [claim], error: null })
      .mockResolvedValueOnce({ data: [{ status: "dead_letter" }], error: null });
    const result = await processLifecycleEffects({ rpc }, "worker-1", 10, {
      receipt: vi.fn(), webhook: vi.fn().mockRejectedValue(new Error("permanent failure")),
    });
    expect(result.deadLettered).toBe(1);
    expect(lifecycleHealthIsAlertable([{
      business_id: "business-1", ready_count: 0, processing_count: 0,
      dead_letter_count: 1, expired_lease_count: 0, stale_expired_lease_count: 0, lag_seconds: 0,
      projection_backlog_count: 0, projection_expired_lease_count: 0,
      projection_stale_expired_lease_count: 0,
      projection_lag_seconds: 0, last_worker_started_at: null,
      last_worker_completed_at: null, last_worker_failed_at: null,
      worker_running: false, worker_last_error: null, scheduler_missed_run: false,
      backlog_breach: false, lease_breach: false,
      missed_run: false, health_status: "dead_letter",
    }])).toBe(true);
  });
});
