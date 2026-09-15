import { describe, expect, it, vi } from "vitest";
import { assertStripeConnectedAccount, faceCreditFromProviderGross, recordStripePayment } from "./stripe-payments";

function table(row: Record<string, unknown> | null) {
  const chain = {
    select: vi.fn(() => chain), eq: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => ({ data: row, error: null })),
    single: vi.fn(async () => ({ data: row, error: null })),
  };
  return chain;
}

describe("Stripe payment authority", () => {
  it("rejects setup/payment events from another connected account", () => {
    expect(() => assertStripeConnectedAccount("acct_business", "acct_attacker")).toThrow(/connected account/i);
    expect(() => assertStripeConnectedAccount("acct_business", null)).toThrow(/connected account/i);
    expect(() => assertStripeConnectedAccount("acct_business", "acct_business")).not.toThrow();
  });

  it("credits only the invoice face amount when a refund includes surcharge", () => {
    expect(faceCreditFromProviderGross(100, 102, 102)).toBe(100);
    expect(faceCreditFromProviderGross(100, 102, 51)).toBe(50);
  });
  it("rejects a signed event from a different connected account", async () => {
    const db = { from: vi.fn(() => table({ stripe_account_id: "acct_business" })) };
    const stripe = { paymentIntents: { retrieve: vi.fn() } };
    await expect(recordStripePayment(db, stripe as never, {
      businessId: "biz-a", invoiceId: "inv-a", piId: "pi-a", amount: 100,
      grossAmount: 100, currency: "AUD", connectedAcct: "acct_attacker",
    })).rejects.toThrow(/connected account/i);
    expect(stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
  });

  it("compares provider capture with invoice credit plus surcharge", async () => {
    const business = table({ stripe_account_id: "acct_business" });
    const invoice = table({ id: "inv-a", user_id: "user-a" });
    const db = { from: vi.fn((name: string) => name === "businesses" ? business : invoice) };
    const stripe = { paymentIntents: { retrieve: vi.fn(async () => ({
      status: "succeeded", currency: "aud", amount_received: 10300, amount: 10300,
      latest_charge: { id: "ch-a", created: 1_700_000_000, currency: "aud", balance_transaction: null },
    })) } };
    await expect(recordStripePayment(db, stripe as never, {
      businessId: "biz-a", invoiceId: "inv-a", piId: "pi-a", amount: 100,
      grossAmount: 102, currency: "AUD", connectedAcct: "acct_business",
    })).rejects.toThrow(/amount or currency/i);
  });
});
