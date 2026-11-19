import { describe, expect, it } from "vitest";
import { quoteConversionBlockReason } from "./quote-conversion-policy";
describe("quote invoice eligibility", () => {
  it.each(["draft", "sent", "rejected", "expired"])("blocks %s with an actionable reason", status => {
    expect(quoteConversionBlockReason({ status })).toContain("acceptance is required");
  });
  it("allows accepted quotes only without an existing invoice", () => {
    expect(quoteConversionBlockReason({ status: "accepted" })).toBeNull();
    expect(quoteConversionBlockReason({ status: "accepted", invoice_id: "existing" })).toContain("already");
  });
});
