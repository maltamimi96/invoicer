import { describe, expect, it, vi } from "vitest";
import {
  fetchProspectActivityTimeline,
  mergeProspectActivityTimeline,
  prospectActivityRoleMayRead,
} from "./activity";

function query(result: { data: unknown[] | null; error: unknown }) {
  const filters: Array<[string, unknown]> = [];
  const chain = {
    filters,
    select: vi.fn(),
    eq: vi.fn((column: string, value: unknown) => { filters.push([column, value]); return chain; }),
    order: vi.fn(() => chain),
    limit: vi.fn(async () => result),
  };
  chain.select.mockReturnValue(chain);
  return chain;
}

describe("prospect activity timeline", () => {
  it("preserves the lifecycle read boundary for MCP service-role callers", () => {
    expect(prospectActivityRoleMayRead("owner")).toBe(true);
    expect(prospectActivityRoleMayRead("admin")).toBe(true);
    expect(prospectActivityRoleMayRead("editor")).toBe(true);
    expect(prospectActivityRoleMayRead("viewer")).toBe(true);
    expect(prospectActivityRoleMayRead("worker")).toBe(false);
  });

  it("merges notes/email with the authoritative promotion event in timestamp order", () => {
    const result = mergeProspectActivityTimeline(
      [{ id: "note-1", type: "note", summary: "Called", created_at: "2026-09-15T18:00:00Z" }],
      [{ id: "event-1", event_type: "prospect_promoted", lead_id: "lead-1", occurred_at: "2026-09-15T17:11:09Z" }],
    );
    expect(result).toEqual([
      { id: "activity:note-1", type: "note", summary: "Called", created_at: "2026-09-15T18:00:00Z", lead_id: null },
      { id: "lifecycle:event-1", type: "converted", summary: "Converted to lead", created_at: "2026-09-15T17:11:09Z", lead_id: "lead-1" },
    ]);
  });

  it("uses stable prefixed IDs and suppresses duplicate source rows", () => {
    const result = mergeProspectActivityTimeline(
      [
        { id: "same", type: "email", summary: "Sent", created_at: "2026-09-15T18:00:00Z" },
        { id: "same", type: "email", summary: "Sent", created_at: "2026-09-15T18:00:00Z" },
      ],
      [
        { id: "same", event_type: "prospect_promoted", lead_id: "lead-1", occurred_at: "2026-09-15T17:00:00Z" },
        { id: "same", event_type: "prospect_promoted", lead_id: "lead-1", occurred_at: "2026-09-15T17:00:00Z" },
      ],
    );
    expect(result.map((item) => item.id)).toEqual(["activity:same", "lifecycle:same"]);
  });

  it("orders the original timestamps by instant even when offsets differ", () => {
    const result = mergeProspectActivityTimeline(
      [{ id: "note", type: "note", summary: "Morning note", created_at: "2026-09-15T18:00:00+10:00" }],
      [{ id: "event", event_type: "prospect_promoted", lead_id: "lead-1", occurred_at: "2026-09-15T17:00:00Z" }],
    );
    expect(result.map((item) => item.id)).toEqual(["lifecycle:event", "activity:note"]);
    expect(result[0].created_at).toBe("2026-09-15T17:00:00Z");
  });

  it("scopes both stores to the active business and requested prospect", async () => {
    const stored = query({ data: [], error: null });
    const lifecycle = query({ data: [], error: null });
    const db = { from: vi.fn((table: string) => table === "prospect_activities" ? stored : lifecycle) };
    await fetchProspectActivityTimeline(db, "biz-a", "prospect-a");
    expect(stored.filters).toEqual(expect.arrayContaining([["business_id", "biz-a"], ["prospect_id", "prospect-a"]]));
    expect(lifecycle.filters).toEqual(expect.arrayContaining([
      ["business_id", "biz-a"], ["prospect_id", "prospect-a"], ["event_type", "prospect_promoted"],
    ]));
  });

  it("fails the combined read instead of presenting a partial or empty history", async () => {
    const stored = query({ data: [], error: null });
    const lifecycle = query({ data: null, error: { message: "denied" } });
    const db = { from: vi.fn((table: string) => table === "prospect_activities" ? stored : lifecycle) };
    await expect(fetchProspectActivityTimeline(db, "biz-a", "prospect-a"))
      .rejects.toThrow("Could not load prospect activity");
  });
});
