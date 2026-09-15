import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("durable post-payment effect boundary", () => {
  it("does not directly dispatch payment effects from ingestion adapters", () => {
    for (const path of [
      "src/lib/stripe-payments.ts",
      "src/lib/revolut-payments.ts",
      "src/lib/actions/invoices.ts",
    ]) {
      const text = source(path);
      expect(text).not.toContain('dispatchWebhook(businessId, "payment.received"');
      expect(text).not.toContain("sendPaymentReceipt(");
    }
    const assistantBridge = source("src/lib/assistant/tool-webhooks.ts");
    expect(assistantBridge).not.toContain('add_invoice_payment: "payment.received"');
    expect(assistantBridge).not.toContain('mark_invoice_paid: "invoice.paid"');
  });

  it("schedules a fail-closed lifecycle worker every five minutes", () => {
    const config = JSON.parse(source("vercel.json")) as { crons: Array<{ path: string; schedule: string }> };
    expect(config.crons).toContainEqual({ path: "/api/cron/payment-lifecycle", schedule: "*/5 * * * *" });
    const route = source("src/app/api/cron/payment-lifecycle/route.ts");
    expect(route).toContain('value === "true"');
    expect(route).toContain("requireCron(request)");
    expect(route).toContain("beginLifecycleEffectRun");
    expect(route).toContain("finishLifecycleEffectRun");
    expect(route).toContain("lifecycleHealthIsAlertable");
  });

  it("passes stable downstream idempotency keys", () => {
    expect(source("src/lib/email.ts")).toContain("{ idempotencyKey }");
    const webhooks = source("src/lib/webhooks.ts");
    expect(webhooks).toContain('headers["Idempotency-Key"] = deliveryKey');
    expect(webhooks).toContain('headers["X-Kirei-Delivery-Id"] = deliveryKey');
  });

  it("binds payment correction labels to their controls", () => {
    const detail = source("src/components/invoices/invoice-detail-client.tsx");
    expect(detail).toContain('htmlFor="payment-correction-amount"');
    expect(detail).toContain('id="payment-correction-amount"');
    expect(detail).toContain('htmlFor="payment-correction-reason"');
    expect(detail).toContain('id="payment-correction-reason"');
  });
});
