import { describe, expect, it, vi } from "vitest";
import { parseLeadIntakeInput } from "./intake-input";
import { ingestLegacyLead } from "./legacy-ingest";

const input = parseLeadIntakeInput({ name: "Sam", email: null }, { defaultSource: "manual" });

function dbResult(data: unknown, error: unknown = null) {
  const single = vi.fn().mockResolvedValue({ data, error });
  const rpc = vi.fn(() => ({ single }));
  return { db: { rpc }, rpc, single };
}

describe("legacy lead ingest adapter", () => {
  it("returns only a lead with an id in the requested business", async () => {
    const fake = dbResult({
      id: "lead-1", business_id: "biz-a", name: "Sam", notes: "private note", source_refs: ["private-ref"],
    });
    await expect(ingestLegacyLead(fake.db, { businessId: "biz-a", userId: "user-a" }, input))
      .resolves.toEqual({ id: "lead-1", business_id: "biz-a" });
    expect(fake.rpc).toHaveBeenCalledWith("upsert_lead", expect.objectContaining({
      p_business_id: "biz-a", p_user_id: "user-a", p_name: "Sam", p_email: null,
    }));
  });

  it.each([
    [null, null, /no lead id/i],
    [{ business_id: "biz-a" }, null, /no lead id/i],
    [{ id: "lead-1", business_id: "biz-b" }, null, /mismatched business/i],
    [null, { message: "private database detail" }, /lead ingest failed/i],
  ])("fails closed for invalid RPC result %#", async (data, error, message) => {
    const fake = dbResult(data, error);
    await expect(ingestLegacyLead(fake.db, { businessId: "biz-a", userId: "user-a" }, input))
      .rejects.toThrow(message);
  });

  it("sanitizes a rejected RPC promise", async () => {
    const db = { rpc: vi.fn(() => ({ single: vi.fn().mockRejectedValue(new Error("private database detail")) })) };
    await expect(ingestLegacyLead(db, { businessId: "biz-a", userId: "user-a" }, input))
      .rejects.toThrow("Lead ingest failed");
  });
});
