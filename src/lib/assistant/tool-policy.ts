import type { Role } from "@/lib/permissions";
import { roleAllowsBusinessAction } from "@/lib/authz/business-actions";

const PRIVILEGED_MONEY_TOOLS = new Set([
  "get_save_card_link",
  "set_customer_autopay",
  "charge_saved_card",
  "finalise_pay_run",
]);

const PRIVILEGED_RECURRING_TOOLS = new Set([
  "create_recurring_invoice",
  "set_recurring_invoice_active",
  "run_recurring_invoice_now",
  "update_recurring_invoice",
  "delete_recurring_invoice",
  "create_recurring_job",
  "set_recurring_active",
  "update_recurring_job",
  "delete_recurring_job",
  "pause_recurring_job",
  "resume_recurring_job",
]);

export function assistantRoleMayInvokeTool(role: Role, tool: string, _args: Record<string, unknown> = {}): boolean {
  // Queue MCP reads require a current, scoped API key. Cookie assistant contexts
  // intentionally have no key ID; do not advertise a service-role fallback.
  if (tool === "list_inbound_reviews" || tool === "get_inbound_review"
    || tool === "resolve_inbound_identity_incomplete") return false;
  return (!PRIVILEGED_MONEY_TOOLS.has(tool) && !PRIVILEGED_RECURRING_TOOLS.has(tool))
    || roleAllowsBusinessAction(role, "sensitive_money");
}
