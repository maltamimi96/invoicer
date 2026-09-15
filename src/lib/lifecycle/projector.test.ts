import { describe, expect, it, vi } from "vitest";

import { projectPaymentNow, projectPendingPayments } from "./projector";

function chain(result: unknown) {
  const maybeSingle = vi.fn().mockResolvedValue(result);
  const limit = vi.fn(() => ({ maybeSingle }));
  const single = vi.fn().mockResolvedValue(result);
  return { limit, single };
}

describe("projectPendingPayments", () => {
  it("claims and projects a bounded batch", async () => {
    const claim1 = chain({ data: { id: "outbox-1" }, error: null });
    const projected = chain({ data: { payment_id: "payment-1", review_required: true }, error: null });
    const empty = chain({ data: null, error: null });
    const rpc = vi.fn()
      .mockReturnValueOnce(claim1)
      .mockReturnValueOnce(projected)
      .mockReturnValueOnce(empty);

    await expect(projectPendingPayments({ rpc }, "worker-1", 25)).resolves.toEqual({
      projected: 1,
      failed: 0,
      reviewRequired: 1,
    });
  });

  it("marks a failed claim and stops instead of immediately reclaiming it", async () => {
    const claim = chain({ data: { id: "outbox-1" }, error: null });
    const failedProjection = chain({ data: null, error: { message: "bad provenance" } });
    const rpc = vi.fn()
      .mockReturnValueOnce(claim)
      .mockReturnValueOnce(failedProjection)
      .mockResolvedValueOnce({ data: true, error: null });

    await expect(projectPendingPayments({ rpc }, "worker-1", 25)).resolves.toEqual({
      projected: 0,
      failed: 1,
      reviewRequired: 0,
    });
    expect(rpc).toHaveBeenCalledTimes(3);
  });
});

describe("projectPaymentNow", () => {
  it("reports pending honestly when the exact projection cannot be claimed", async () => {
    const rpc = vi.fn(() => ({ single: vi.fn().mockResolvedValue({ data: null, error: { code: "55000" } }) }));
    await expect(projectPaymentNow({ rpc }, "outbox-1", "webhook-1")).resolves.toBe("pending");
  });
});
