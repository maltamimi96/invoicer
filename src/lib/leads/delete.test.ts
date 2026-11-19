import { describe, expect, it, vi } from "vitest";
import {
  deleteLeadRecord,
  INBOUND_LEAD_DELETE_MESSAGE,
  LINKED_PROSPECT_DELETE_MESSAGE,
  leadDeletionProtectionMessage,
} from "./delete";

function fakeDb(options: {
  inbound?: boolean; leadLookupError?: boolean; leadMissing?: boolean; malformedLead?: boolean;
  linked?: boolean; prospectLookupError?: boolean; deleted?: boolean; deleteError?: boolean;
} = {}) {
  const deleteCall = vi.fn();
  const eqCalls: Array<[string, unknown]> = [];
  const from = vi.fn((table: string) => {
    let deleting = false;
    const api = {
      select: vi.fn(() => api),
      eq: vi.fn((field: string, value: unknown) => { eqCalls.push([field, value]); return api; }),
      limit: vi.fn(() => api),
      delete: vi.fn(() => { deleting = true; deleteCall(); return api; }),
      maybeSingle: vi.fn(async () => {
        if (table === "prospects") return { data: options.linked ? { id: "prospect-1" } : null, error: options.prospectLookupError ? { message: "failed" } : null };
        if (!deleting) return { data: options.leadMissing ? null : options.malformedLead ? {} : { id: "lead-1", source_connection_id: options.inbound ? "connection-1" : null }, error: options.leadLookupError ? { message: "failed" } : null };
        return { data: options.deleted === false ? null : { id: "lead-1" }, error: options.deleteError ? { message: "failed" } : null };
      }),
    };
    return api;
  });
  return { db: { from }, from, deleteCall, eqCalls };
}

describe("safe lead deletion", () => {
  it("refuses tracked inbound provenance before prospect lookup or delete", async () => {
    const fake = fakeDb({ inbound: true });
    await expect(deleteLeadRecord(fake.db, "biz-a", "lead-1")).rejects.toThrow(INBOUND_LEAD_DELETE_MESSAGE);
    expect(fake.from).toHaveBeenCalledTimes(1);
    expect(fake.deleteCall).not.toHaveBeenCalled();
    expect(fake.eqCalls).toEqual(expect.arrayContaining([["id", "lead-1"], ["business_id", "biz-a"]]));
  });

  it("fails closed when provenance lookup errors, is missing, or is malformed", async () => {
    for (const options of [{ leadLookupError: true }, { leadMissing: true }, { malformedLead: true }]) {
      const fake = fakeDb(options);
      await expect(deleteLeadRecord(fake.db, "biz-a", "lead-1")).rejects.toThrow();
      expect(fake.deleteCall).not.toHaveBeenCalled();
    }
  });

  it("refuses a converted-prospect lead before any delete", async () => {
    const fake = fakeDb({ linked: true });
    await expect(deleteLeadRecord(fake.db, "biz-a", "lead-1")).rejects.toThrow(LINKED_PROSPECT_DELETE_MESSAGE);
    expect(fake.deleteCall).not.toHaveBeenCalled();
  });

  it("fails closed when the linked-prospect check is unavailable", async () => {
    const fake = fakeDb({ prospectLookupError: true });
    await expect(deleteLeadRecord(fake.db, "biz-a", "lead-1")).rejects.toThrow("could not be checked");
    expect(fake.deleteCall).not.toHaveBeenCalled();
  });

  it("deletes an unlinked manual same-business lead and confirms one returned row", async () => {
    const fake = fakeDb();
    await expect(deleteLeadRecord(fake.db, "biz-a", "lead-1")).resolves.toBeUndefined();
    expect(fake.deleteCall).toHaveBeenCalledOnce();
    expect(fake.from.mock.calls.map(([table]) => table)).toEqual(["leads", "prospects", "leads"]);
  });

  it("does not report success for a missing delete result", async () => {
    const fake = fakeDb({ deleted: false });
    await expect(deleteLeadRecord(fake.db, "biz-a", "lead-1")).rejects.toThrow("not found");
  });

  it("prioritises inbound audit retention over converted-prospect copy", () => {
    expect(leadDeletionProtectionMessage({ source_connection_id: "connection-1" }, true)).toBe(INBOUND_LEAD_DELETE_MESSAGE);
    expect(leadDeletionProtectionMessage({ source_connection_id: null }, true)).toBe(LINKED_PROSPECT_DELETE_MESSAGE);
    expect(leadDeletionProtectionMessage({ source_connection_id: null }, false)).toBeNull();
  });
});
