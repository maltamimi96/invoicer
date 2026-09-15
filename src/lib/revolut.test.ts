import { describe, expect, it } from "vitest";
import { revolutCorrectionAmount } from "./revolut";

describe("revolutCorrectionAmount", () => {
  it("uses the authoritative partial refund rather than the original order", () => {
    expect(revolutCorrectionAmount({
      id: "ord_1", state: "REFUNDED", order_amount: { value: 10_000, currency: "AUD" },
      refunded_amount: { value: 2_500, currency: "AUD" },
    })).toEqual({ amount: 25, currency: "AUD" });
  });

  it("fails closed when no correction amount is reported", () => {
    expect(revolutCorrectionAmount({ id: "ord_1", state: "REFUNDED", amount: 10_000, currency: "AUD" })).toBeNull();
  });
});
