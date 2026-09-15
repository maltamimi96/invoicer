import { describe, expect, it, vi } from "vitest";

import { assertOfflinePaymentCorrectable, recordCommittedPayment, recordPaymentReversal } from "./payments";

const base = {
  businessId: "business-1",
  invoiceId: "invoice-1",
  userId: "user-1",
  amount: 125,
  date: "2026-09-15",
  method: "bank_transfer",
  reference: "BANK-42",
  operationId: "11111111-1111-4111-8111-111111111111",
};

function rpcDb(data: Record<string, unknown>) {
  const single = vi.fn().mockResolvedValue({ data, error: null });
  const rpc = vi.fn(() => ({ single }));
  return { db: { rpc }, rpc };
}

describe("recordCommittedPayment", () => {
  it("commits offline evidence through the owner/admin RPC and reports pending projection", async () => {
    const { db, rpc } = rpcDb({ payment_id: "payment-1", outbox_id: "outbox-1", already_recorded: false });

    await expect(recordCommittedPayment(db, base)).resolves.toEqual({
      kind: "created",
      paymentId: "payment-1",
      outboxId: "outbox-1",
      projection: "pending",
    });
    expect(rpc).toHaveBeenCalledWith("record_offline_payment", {
      p_business_id: "business-1",
      p_invoice_id: "invoice-1",
      p_amount: 125,
      p_effective_at: "2026-09-15T00:00:00.000Z",
      p_method: "bank_transfer",
      p_reference: "BANK-42",
      p_notes: null,
      p_operation_id: base.operationId,
      p_actor_id: "user-1",
    });
  });

  it("maps a command retry without inferring state from a unique-violation lookup", async () => {
    const { db } = rpcDb({ payment_id: "payment-1", outbox_id: "outbox-1", already_recorded: true });
    await expect(recordCommittedPayment(db, base)).resolves.toMatchObject({ kind: "reused", projection: "pending" });
  });

  it("rejects weak manual evidence before touching the database", async () => {
    const { db, rpc } = rpcDb({});

    await expect(recordCommittedPayment(db, { ...base, reference: "", notes: "" }))
      .rejects.toThrow(/reference or note/i);
    await expect(recordCommittedPayment(db, { ...base, operationId: "retry-me" }))
      .rejects.toThrow(/operation ID/i);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("uses the trusted provider RPC with a deterministic operation UUID", async () => {
    const { db, rpc } = rpcDb({ payment_id: "payment-2", outbox_id: "outbox-2", already_recorded: false });

    await recordCommittedPayment(db, {
      ...base,
      provider: "stripe",
      providerPaymentId: "pi_123",
      providerFinalStatus: "succeeded",
      currency: "AUD",
      effectiveAt: "2026-09-15T02:03:04.000Z",
      operationId: null,
    });
    expect(rpc).toHaveBeenCalledWith("record_provider_payment", expect.objectContaining({
      p_provider: "stripe",
      p_provider_payment_id: "pi_123",
      p_operation_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      p_effective_at: "2026-09-15T02:03:04.000Z",
    }));
  });
});

describe("recordPaymentReversal", () => {
  it("allows only immutable committed offline evidence into the manual correction workflow", () => {
    expect(() => assertOfflinePaymentCorrectable({ provider: null, evidence_kind: "payment", evidence_status: "committed" })).not.toThrow();
    expect(() => assertOfflinePaymentCorrectable({ provider: "stripe", evidence_kind: "payment", evidence_status: "committed" })).toThrow(/offline/i);
    expect(() => assertOfflinePaymentCorrectable({ provider: null, evidence_kind: "correction", evidence_status: "committed" })).toThrow(/offline/i);
    expect(() => assertOfflinePaymentCorrectable({ provider: null, evidence_kind: "payment", evidence_status: "pending" })).toThrow(/offline/i);
  });
  it("records provider correction evidence through the shared command", async () => {
    const single = vi.fn().mockResolvedValue({ data: { payment_id: "rev-a", outbox_id: "out-a", already_recorded: false }, error: null });
    const rpc = vi.fn(() => ({ single }));
    await expect(recordPaymentReversal({ rpc }, {
      businessId: "biz-a", originalPaymentId: "pay-a", kind: "refund", amount: 20,
      effectiveAt: "2026-09-15T01:00:00Z", reason: "Stripe refund", provider: "stripe", providerEventId: "evt-a",
    })).resolves.toMatchObject({ kind: "created", paymentId: "rev-a", projection: "pending" });
    expect(rpc).toHaveBeenCalledWith("record_payment_reversal", expect.objectContaining({
      p_original_payment_id: "pay-a", p_kind: "refund", p_provider_event_id: "evt-a",
    }));
  });

  it("requires a stable operation UUID and meaningful reason for manual corrections", async () => {
    const { db, rpc } = rpcDb({ payment_id: "rev-a", outbox_id: "out-a", already_recorded: false });
    const correction = {
      businessId: "biz-a", originalPaymentId: "pay-a", kind: "correction" as const, amount: 20,
      effectiveAt: "2026-09-15T01:00:00Z", reason: "Duplicate bank entry", actorUserId: "owner-a",
      operationId: "22222222-2222-4222-8222-222222222222",
    };
    await expect(recordPaymentReversal(db, correction)).resolves.toMatchObject({ kind: "created", projection: "pending" });
    expect(rpc).toHaveBeenCalledWith("record_payment_reversal", expect.objectContaining({
      p_kind: "correction", p_reason: "Duplicate bank entry", p_actor_id: "owner-a",
      p_operation_id: correction.operationId,
    }));

    await expect(recordPaymentReversal(db, { ...correction, operationId: "retry-me" })).rejects.toThrow(/operation ID/i);
    await expect(recordPaymentReversal(db, { ...correction, reason: " " })).rejects.toThrow(/reason/i);
  });
});
