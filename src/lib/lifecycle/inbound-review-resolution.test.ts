import { describe, expect, it, vi } from "vitest";
import {
  InboundReviewCorrectionError,
  parseInboundIdentityCorrection,
  parseInboundReviewResolutionReceipt,
  resolveApiKeyInboundIdentityIncomplete,
  resolveInboundIdentityIncomplete,
} from "./inbound-review-resolution";

const ids = {
  reviewId: "10000000-0000-4000-8000-000000000001",
  operationId: "20000000-0000-4000-8000-000000000002",
};
const receipt = {
  reviewId: ids.reviewId,
  inboundEventId: "30000000-0000-4000-8000-000000000003",
  leadId: "40000000-0000-4000-8000-000000000004",
  correctionId: "50000000-0000-4000-8000-000000000005",
  lifecycleEventId: "60000000-0000-4000-8000-000000000006",
  replayed: false,
};

describe("inbound identity correction", () => {
  it.each([
    [{ name: " Sam ", email: " SAM@EXAMPLE.TEST ", phone: null }, { name: "Sam", email: "sam@example.test", phone: null }],
    [{ name: " Sam ", email: null, phone: " +61400111222 " }, { name: "Sam", email: null, phone: "+61400111222" }],
    [{ name: " Sam ", email: "sam@example.test", phone: "+61400111222" }, { name: "Sam", email: "sam@example.test", phone: "+61400111222" }],
  ])("normalizes a complete correction %#", (identity, expected) => {
    expect(parseInboundIdentityCorrection({ ...ids, ...identity })).toEqual({ ...ids, ...expected });
  });

  it.each([
    [{ name: "", email: "sam@example.test", phone: null }, "name"],
    [{ name: "Sam", email: "bad", phone: "+61400111222" }, "email"],
    [{ name: "Sam", email: "sam@example.test", phone: "0400 111 222" }, "phone"],
    [{ name: "Sam", email: "", phone: "" }, "form"],
    [{ name: "x".repeat(201), email: "sam@example.test", phone: null }, "name"],
    [{ name: "Sam", email: `${"x".repeat(310)}@example.test`, phone: null }, "email"],
    [{ name: "Sam", email: null, phone: `+${"1".repeat(32)}` }, "phone"],
  ])("rejects invalid correction fields %#", (identity, field) => {
    try { parseInboundIdentityCorrection({ ...ids, ...identity }); throw new Error("expected rejection"); }
    catch (error) { expect(error).toBeInstanceOf(InboundReviewCorrectionError); expect((error as InboundReviewCorrectionError).field).toBe(field); }
  });

  it("rejects context smuggling and malformed identifiers", () => {
    expect(() => parseInboundIdentityCorrection({ ...ids, name: "Sam", email: "sam@example.test", phone: null, businessId: ids.reviewId }))
      .toThrow(/unsupported fields/i);
    expect(() => parseInboundIdentityCorrection({ ...ids, reviewId: "bad", name: "Sam", email: "sam@example.test", phone: null }))
      .toThrow(/review is invalid/i);
  });
});

describe("inbound resolution receipt", () => {
  it.each([false, true])("accepts only the minimal receipt (replayed=%s)", replayed => {
    expect(parseInboundReviewResolutionReceipt({ ...receipt, replayed })).toEqual({ ...receipt, replayed });
  });
  it.each([
    null,
    { ...receipt, leadId: null },
    { ...receipt, reviewId: "bad" },
    { ...receipt, replayed: "false" },
    { ...receipt, candidateId: receipt.leadId },
  ])("rejects malformed or expanded receipts %#", value => {
    expect(() => parseInboundReviewResolutionReceipt(value)).toThrow();
  });
});

function databaseResult(data: unknown, error: unknown = null, rejects = false) {
  const single = rejects
    ? vi.fn().mockRejectedValue(new Error("private database detail"))
    : vi.fn().mockResolvedValue({ data, error });
  const rpc = vi.fn((_name: string, _args: Record<string, unknown>) => ({ single }));
  return { db: { rpc }, rpc, single };
}

const correction = { ...ids, name: "Sam", email: "sam@example.test", phone: null };
const databaseReceipt = {
  review_id: receipt.reviewId,
  inbound_event_id: receipt.inboundEventId,
  lead_id: receipt.leadId,
  correction_id: receipt.correctionId,
  lifecycle_event_id: receipt.lifecycleEventId,
  replayed: false,
};

describe("inbound resolution command adapters", () => {
  it("calls the session wrapper exactly once with the frozen arguments", async () => {
    const fake = databaseResult(databaseReceipt);
    await expect(resolveInboundIdentityIncomplete(fake.db, receipt.inboundEventId, correction)).resolves.toEqual(receipt);
    expect(fake.rpc).toHaveBeenCalledOnce();
    expect(fake.rpc).toHaveBeenCalledWith("resolve_inbound_identity_incomplete_v1", {
      p_expected_business_id: receipt.inboundEventId,
      p_review_id: ids.reviewId,
      p_operation_id: ids.operationId,
      p_name: "Sam",
      p_email: "sam@example.test",
      p_phone: null,
    });
    expect(Object.keys(fake.rpc.mock.calls[0][1])).toEqual([
      "p_expected_business_id", "p_review_id", "p_operation_id", "p_name", "p_email", "p_phone",
    ]);
    expect(fake.rpc.mock.calls[0][1]).not.toHaveProperty("p_source");
    expect(fake.rpc.mock.calls[0][1]).not.toHaveProperty("p_campaign_source");
  });

  it("calls the current API-key wrapper and never constructs a client when key identity is absent", async () => {
    const fake = databaseResult({ ...databaseReceipt, replayed: true });
    const getDb = vi.fn(() => fake.db);
    await expect(resolveApiKeyInboundIdentityIncomplete(getDb, {
      businessId: receipt.inboundEventId, keyId: receipt.correctionId,
    }, correction)).resolves.toEqual({ ...receipt, replayed: true });
    expect(fake.rpc).toHaveBeenCalledWith("resolve_api_key_inbound_identity_incomplete_v1", {
      p_api_key_id: receipt.correctionId,
      p_expected_business_id: receipt.inboundEventId,
      p_review_id: ids.reviewId,
      p_operation_id: ids.operationId,
      p_name: "Sam",
      p_email: "sam@example.test",
      p_phone: null,
    });
    const lazy = vi.fn(() => fake.db);
    await expect(resolveApiKeyInboundIdentityIncomplete(lazy, { businessId: receipt.inboundEventId }, correction))
      .rejects.toThrow("Inbound review resolution unavailable");
    expect(lazy).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...databaseReceipt, review_id: receipt.correctionId }, null, false],
    [{ ...databaseReceipt, private_field: "PII" }, null, false],
    [null, { message: "private@example.invalid" }, false],
    [null, null, true],
  ])("returns only a generic error for malformed/failed commands %#", async (data, error, rejects) => {
    await expect(resolveInboundIdentityIncomplete(databaseResult(data, error, rejects).db, receipt.inboundEventId, correction))
      .rejects.toThrow(/^Inbound review resolution unavailable$/);
  });
});

