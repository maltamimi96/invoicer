import { describe, expect, it } from "vitest";
import { assistantRoleMayInvokeTool } from "./tool-policy";

describe("cookie assistant tool policy", () => {
  it("denies editor money tools but preserves ordinary sales tools", () => {
    expect(assistantRoleMayInvokeTool("editor", "get_save_card_link")).toBe(false);
    expect(assistantRoleMayInvokeTool("editor", "set_customer_autopay")).toBe(false);
    expect(assistantRoleMayInvokeTool("editor", "charge_saved_card")).toBe(false);
    expect(assistantRoleMayInvokeTool("editor", "finalise_pay_run")).toBe(false);
    expect(assistantRoleMayInvokeTool("viewer", "finalise_pay_run")).toBe(false);
    expect(assistantRoleMayInvokeTool("worker", "finalise_pay_run")).toBe(false);
    expect(assistantRoleMayInvokeTool("editor", "create_quote")).toBe(true);
  });

  it("allows owner/admin money tools", () => {
    expect(assistantRoleMayInvokeTool("owner", "charge_saved_card")).toBe(true);
    expect(assistantRoleMayInvokeTool("admin", "set_customer_autopay")).toBe(true);
    expect(assistantRoleMayInvokeTool("owner", "finalise_pay_run")).toBe(true);
    expect(assistantRoleMayInvokeTool("admin", "finalise_pay_run")).toBe(true);
  });

  it("denies every recurring mutation/run tool to editors regardless of payload", () => {
    for (const tool of [
      "create_recurring_invoice", "set_recurring_invoice_active", "run_recurring_invoice_now",
      "update_recurring_invoice", "delete_recurring_invoice", "create_recurring_job",
      "set_recurring_active", "update_recurring_job", "delete_recurring_job",
      "pause_recurring_job", "resume_recurring_job",
    ]) {
      expect(assistantRoleMayInvokeTool("editor", tool, { auto_charge: false })).toBe(false);
      expect(assistantRoleMayInvokeTool("owner", tool)).toBe(true);
      expect(assistantRoleMayInvokeTool("admin", tool)).toBe(true);
    }
  });
});
