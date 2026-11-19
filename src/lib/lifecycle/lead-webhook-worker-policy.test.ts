import { describe, expect, it } from "vitest";

import { leadWebhookWorkerEnabled } from "./lead-webhook-worker-policy";

describe("leadWebhookWorkerEnabled", () => {
  it("enables only the exact true value", () => {
    expect(leadWebhookWorkerEnabled("true")).toBe(true);
    expect(leadWebhookWorkerEnabled("TRUE")).toBe(false);
    expect(leadWebhookWorkerEnabled("1")).toBe(false);
    expect(leadWebhookWorkerEnabled("false")).toBe(false);
  });

  it("defaults to disabled", () => {
    expect(leadWebhookWorkerEnabled()).toBe(false);
  });
});

