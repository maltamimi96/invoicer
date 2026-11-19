import { describe, expect, it } from "vitest";
import { paymentLifecycleWorkersEnabled } from "./payment-lifecycle-worker-policy";

describe("paymentLifecycleWorkersEnabled", () => {
  it("enables only the exact true value", () => {
    expect(paymentLifecycleWorkersEnabled("true")).toBe(true);
    expect(paymentLifecycleWorkersEnabled("false")).toBe(false);
    expect(paymentLifecycleWorkersEnabled("TRUE")).toBe(false);
  });

  it("defaults to disabled", () => {
    expect(paymentLifecycleWorkersEnabled()).toBe(false);
  });
});
