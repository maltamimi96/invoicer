import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("mobile invoice payment boundary", () => {
  const detail = readFileSync(join(process.cwd(), "mobile/app/invoices/[id].tsx"), "utf8");
  const ledger = readFileSync(join(process.cwd(), "mobile/src/lib/payments-ledger.ts"), "utf8");

  it("has no synthetic mark-paid or full-balance settlement path", () => {
    expect(detail).not.toContain('label="Mark paid"');
    expect(detail).not.toContain('"draft", "sent", "paid", "cancelled"');
    expect(detail).not.toContain("settleInvoiceToPaid");
    expect(ledger).not.toContain("settleInvoiceToPaid");
    expect(ledger).not.toContain("Manual — marked paid");
  });

  it("keeps explicit amount and method evidence recording", () => {
    expect(detail).toContain('label="Record payment"');
    expect(detail).toContain("recordOfflinePayment");
    expect(ledger).toContain("p_amount: opts.amount");
    expect(ledger).toContain("p_method: opts.method");
    expect(detail).toContain("accessibilityLabel={`Payment amount in ${currency}`}");
    expect(detail).toContain('accessibilityRole="radio"');
    expect(detail).toContain("accessibilityState={{ selected: method === m }}");
  });
});
