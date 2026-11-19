import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  new URL("./with-local-supabase.mjs", import.meta.url),
  "utf8",
);

describe("local Lead webhook containment", () => {
  it("overrides inherited worker and cron values, then fails closed before starting Next", () => {
    const inheritedEnvironment = source.indexOf("...process.env");
    const disabledWorker = source.indexOf('LEAD_WEBHOOK_WORKER_ENABLED: "false"');
    const emptyCronSecret = source.indexOf('CRON_SECRET: ""');
    const containmentGuard = source.indexOf(
      'env.LEAD_WEBHOOK_WORKER_ENABLED !== "false" || env.CRON_SECRET !== ""',
    );
    const nextStart = source.indexOf('run("next"');

    expect(inheritedEnvironment).toBeGreaterThanOrEqual(0);
    expect(disabledWorker).toBeGreaterThan(inheritedEnvironment);
    expect(emptyCronSecret).toBeGreaterThan(inheritedEnvironment);
    expect(containmentGuard).toBeGreaterThan(disabledWorker);
    expect(containmentGuard).toBeGreaterThan(emptyCronSecret);
    expect(nextStart).toBeGreaterThan(containmentGuard);
  });

  it("clears provider and privileged local-server credentials after inherited environment values", () => {
    const inheritedEnvironment = source.indexOf("...process.env");
    for (const name of [
      "RESEND_API_KEY",
      "RESEND_WEBHOOK_SECRET",
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
      "CLICKSEND_API_KEY",
      "CLICKSEND_USERNAME",
      "ANTHROPIC_API_KEY",
      "OPENAI_API_KEY",
      "GOOGLE_PLACES_API_KEY",
      "TELEGRAM_BOT_TOKEN",
      "SENTRY_DSN",
      "APP_ENCRYPTION_KEY",
      "ONBOARDING_SECRET_KEY",
      "INTERNAL_API_KEY",
      "CRON_SECRET",
    ]) {
      expect(source.indexOf(`${name}: ""`)).toBeGreaterThan(inheritedEnvironment);
    }
  });
});
