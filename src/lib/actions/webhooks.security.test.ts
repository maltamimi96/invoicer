import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("webhook action destination boundary", () => {
  it("validates create and re-enable through the shared destination policy", () => {
    const text = readFileSync(resolve(process.cwd(), "src/lib/actions/webhooks.ts"), "utf8");
    expect(text.match(/resolveWebhookDestination\(/g)).toHaveLength(2);
    expect(text).toContain("url: destination.url.toString()");
    expect(text).toContain("if (enabled)");
  });

  it("validates every delivery and never stores remote response bodies", () => {
    const text = readFileSync(resolve(process.cwd(), "src/lib/webhooks.ts"), "utf8");
    expect(text).toContain("postWebhookToValidatedDestination(webhook.url");
    expect(text).toContain("response_body: null");
    expect(text).not.toContain("response.text()");
    expect(text).not.toContain("redirect: \"follow\"");
    const policy = readFileSync(resolve(process.cwd(), "src/lib/webhook-destination.ts"), "utf8");
    expect(policy).toContain("lookup: (_hostname, _options, callback) => callback(null, destination.address, destination.family)");
    expect(policy).toContain("response.destroy()");
    const actions = readFileSync(resolve(process.cwd(), "src/lib/actions/webhooks.ts"), "utf8");
    expect(actions).toContain('.select("id, webhook_id, event, status_code, success, created_at")');
    expect(actions).toContain('error: delivery.success ? null : "Delivery failed"');
  });
});
