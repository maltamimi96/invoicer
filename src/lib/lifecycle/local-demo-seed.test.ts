import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("scripts/seed-local-demo.mjs", "utf8");

describe("additive local demo safety contract", () => {
  it("discovers local credentials from the local CLI and asserts both URLs are loopback", () => {
    expect(source).toContain('["status", "-o", "env"]');
    expect(source).toContain('["API_URL", "DB_URL"]');
    expect(source).toContain("Refusing non-loopback");
    expect(source).not.toContain("dotenv");
    expect(source).not.toMatch(/db reset|--linked|db push|\.from\([^)]*\)\.delete\(/);
  });

  it("uses trusted lifecycle commands instead of direct customer or payment evidence insertion", () => {
    for (const command of ["create_lead_account", "promote_prospect_to_lead", "set_lead_stage", "consume_quote_acceptance_capability", "convert_accepted_quote_to_invoice", "record_offline_payment", "project_customer_lifecycle_payment_now", "classify_form_purpose", "issue_public_form_invite"]) expect(source).toContain(command);
    expect(source).not.toMatch(/add\("(?:customers|payments)"/);
  });

  it("restores exact rollout state and has a bounded projection-only path", () => {
    expect(source).toContain("CREATE TEMP TABLE demo_saved_rollout");
    expect(source).toContain("FROM demo_saved_rollout");
    expect(source).toContain("Rollout control preservation check failed");
    expect(source).toContain('--project-only');
    expect(source).toContain('.limit(100)');
    expect(source).not.toContain("claim_customer_lifecycle_effects");
  });

  it("uses fictional recipients and disables external work", () => {
    expect(source).toContain("@kirei.test");
    expect(source).toContain('"automations_settings","outreach_settings"');
    expect(source).toContain("auto_charge: false, send_email: false, active: false");
    expect(source).toContain("notify_customer_email: false, notify_customer_sms: false");
    expect(source).not.toMatch(/fetch\(|sendEmail\(|dispatchWebhook\(/);
  });
});
