import { describe, expect, it } from "vitest";
import { quoteEditorUpdate } from "./quote-editor-update";

describe("quote editor update boundary", () => {
  const existing = { customer_id: "customer-a", invoice_id: null };
  it("removes unchanged identity links while preserving pricing and content", () => {
    expect(quoteEditorUpdate({ ...existing, total: 1100, subtotal: 1000, tax_total: 100, notes: "Local test", status: "draft" }, existing))
      .toEqual({ total: 1100, subtotal: 1000, tax_total: 100, notes: "Local test", status: "draft" });
  });
  it("rejects reassignment rather than silently ignoring it", () => {
    expect(() => quoteEditorUpdate({ ...existing, customer_id: "other-business-client" }, existing)).toThrow("cannot be changed");
    expect(() => quoteEditorUpdate({ ...existing, invoice_id: "other-invoice" }, existing)).toThrow("cannot be changed");
  });
  it("preserves existing invoice links outside the update payload", () => {
    const linked = { ...existing, invoice_id: "invoice-a" };
    expect(quoteEditorUpdate({ ...linked, total: 1100 }, linked)).toEqual({ total: 1100 });
  });
});
