import { describe, expect, it } from "vitest";
import { assertCleanupAuditTenant, validateCleanupAuditLog, validateCleanupChanges } from "./policy";

describe("cleanup policy", () => {
  it("accepts a registered operation and field", () => {
    expect(() => validateCleanupChanges("leads", [{ op: "update", payload: { op: "update", table: "leads", id: "lead-a", patch: { status: "lost" } } }])).not.toThrow();
  });

  it("rejects table, field and FK injection", () => {
    expect(() => validateCleanupChanges("leads", [{ op: "delete", payload: { op: "delete", table: "businesses", id: "biz-a" } }])).toThrow();
    expect(() => validateCleanupChanges("leads", [{ op: "update", payload: { op: "update", table: "leads", id: "lead-a", patch: { business_id: "other" } } }])).toThrow();
    expect(() => validateCleanupChanges("customers", [{ op: "merge", payload: { op: "merge", table: "customers", survivor_id: "a", duplicate_ids: ["b"], fk_columns: [{ table: "businesses", column: "user_id" }] } }])).toThrow();
    const duplicateFks = ["invoices", "quotes", "work_orders", "leads", "contacts", "contacts"]
      .map((table) => ({ table, column: "customer_id" }));
    expect(() => validateCleanupChanges("customers", [{ op: "merge", payload: { op: "merge", table: "customers", survivor_id: "a", duplicate_ids: ["b"], fk_columns: duplicateFks } }])).toThrow();
    expect(() => validateCleanupChanges("leads", [{ op: "update", payload: { op: "update", table: "leads", id: "lead-a", patch: { status: "won" } } }])).toThrow();
    expect(() => validateCleanupChanges("invoices", [{ op: "update", payload: { op: "update", table: "invoices", id: "inv-a", patch: { status: "paid" } } }])).toThrow();
    expect(() => validateCleanupChanges("quotes", [{ op: "update", payload: { op: "update", table: "quotes", id: "quote-a", patch: { status: "accepted" } } }])).toThrow();
  });

  it("rejects cross-tenant audit material", () => {
    expect(() => assertCleanupAuditTenant([{ before: { business_id: "other" } }], "biz-a")).toThrow();
  });

  it("allows undo audit merges with zero or a subset of captured FK rows", () => {
    const base = { op: "merge", table: "customers", before: [{ id: "dup", business_id: "biz-a" }], after: { survivor_id: "keep" } };
    expect(() => validateCleanupAuditLog("customers", [{ ...base, fk_updates: [] }], "biz-a")).not.toThrow();
    expect(() => validateCleanupAuditLog("customers", [{ ...base, fk_updates: [{ table: "invoices", column: "customer_id", row_id: "inv", from: "dup", to: "keep" }] }], "biz-a")).not.toThrow();
    expect(() => validateCleanupAuditLog("customers", [{ ...base, fk_updates: [
      { table: "invoices", column: "customer_id", row_id: "inv", from: "dup", to: "keep" },
      { table: "invoices", column: "customer_id", row_id: "inv", from: "dup", to: "keep" },
    ] }], "biz-a")).toThrow();
    expect(() => validateCleanupAuditLog("customers", [{ ...base, fk_updates: [{ table: "businesses", column: "user_id" }] }], "biz-a")).toThrow();
    expect(() => validateCleanupAuditLog("customers", [{ ...base, fk_updates: [{ table: "invoices", column: "customer_id", row_id: "inv", from: "foreign", to: "keep" }] }], "biz-a")).toThrow();
    expect(() => validateCleanupAuditLog("customers", [{ ...base, fk_updates: [{ table: "invoices", column: "customer_id", row_id: "inv", from: "dup", to: "other" }] }], "biz-a")).toThrow();
  });
});
