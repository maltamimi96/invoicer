import { describe, expect, it, vi } from "vitest";
import { CONVERTED_PROSPECT_DELETE_MESSAGE, deleteProspectRecords, prospectDeletionProtectionMessage } from "./delete";

type Row = { id: string; status: string; lead_id: string | null };
function fakeDb(options: { rows?: unknown[]; lookupError?: boolean; deleted?: Array<{ id: string }>; deleteError?: boolean } = {}) {
  const deleteCall = vi.fn(); const eqCalls: Array<[string, unknown]> = []; const inCalls: Array<[string, unknown[]]> = [];
  const from = vi.fn(() => {
    let deleting = false;
    const api = {
      select: vi.fn(() => deleting ? Promise.resolve({ data: options.deleted ?? (options.rows ?? []).map((row: any) => ({ id: row.id })), error: options.deleteError ? { message: "failed" } : null }) : api),
      in: vi.fn((field: string, values: unknown[]) => { inCalls.push([field, values]); return api; }),
      eq: vi.fn((field: string, value: unknown) => { eqCalls.push([field, value]); return deleting ? api : Promise.resolve({ data: options.rows ?? [], error: options.lookupError ? { message: "failed" } : null }); }),
      delete: vi.fn(() => { deleting = true; deleteCall(); return api; }),
    };
    return api;
  });
  return { db: { from }, deleteCall, eqCalls, inCalls };
}
const manual = (id: string): Row => ({ id, status: "new", lead_id: null });

describe("safe prospect deletion", () => {
  it("refuses converted or lead-linked provenance", async () => {
    for (const row of [
      { id: "p-1", status: "converted", lead_id: "lead-1" },
      { id: "p-1", status: "contacted", lead_id: "lead-1" },
    ]) {
      const fake = fakeDb({ rows: [row] });
      await expect(deleteProspectRecords(fake.db, "biz-a", ["p-1"])).rejects.toThrow(CONVERTED_PROSPECT_DELETE_MESSAGE);
      expect(fake.deleteCall).not.toHaveBeenCalled();
    }
  });

  it("fails closed on lookup error, missing, duplicate, or malformed rows", async () => {
    for (const options of [
      { rows: [manual("p-1")], lookupError: true }, { rows: [manual("p-1")] },
      { rows: [manual("p-1"), manual("p-1")] }, { rows: [{ id: "p-1", status: "new" }] },
    ]) {
      const fake = fakeDb(options);
      await expect(deleteProspectRecords(fake.db, "biz-a", ["p-1", "p-2"])).rejects.toThrow();
      expect(fake.deleteCall).not.toHaveBeenCalled();
    }
  });

  it("deduplicates ids and confirms one tenant-scoped delete statement", async () => {
    const fake = fakeDb({ rows: [manual("p-1"), manual("p-2")] });
    await expect(deleteProspectRecords(fake.db, "biz-a", ["p-1", "p-1", "p-2"])).resolves.toBe(2);
    expect(fake.deleteCall).toHaveBeenCalledOnce();
    expect(fake.inCalls).toEqual([["id", ["p-1", "p-2"]], ["id", ["p-1", "p-2"]]]);
    expect(fake.eqCalls).toEqual([["business_id", "biz-a"], ["business_id", "biz-a"]]);
  });

  it("does not report an unconfirmed delete count", async () => {
    const fake = fakeDb({ rows: [manual("p-1"), manual("p-2")], deleted: [{ id: "p-1" }] });
    await expect(deleteProspectRecords(fake.db, "biz-a", ["p-1", "p-2"])).rejects.toThrow("could not be confirmed");
  });

  it("exposes the same rule to web clients", () => {
    expect(prospectDeletionProtectionMessage({ status: "converted", lead_id: null })).toBe(CONVERTED_PROSPECT_DELETE_MESSAGE);
    expect(prospectDeletionProtectionMessage({ status: "contacted", lead_id: "lead-1" })).toBe(CONVERTED_PROSPECT_DELETE_MESSAGE);
    expect(prospectDeletionProtectionMessage({ status: "new", lead_id: null })).toBeNull();
  });
});
