import type { ApiScope } from "@/types/database";

const REQUIRED: Record<string, readonly ApiScope[]> = {
  search_customers: ["customers:read"],
  create_customer: ["customers:write"],
  get_customer_details: ["customers:read", "quotes:read", "invoices:read", "work_orders:read"],
  search_products: ["products:read"],
  create_work_order: ["work_orders:write"],
  list_work_orders: ["work_orders:read"],
  create_quote: ["quotes:write"],
  list_quotes: ["quotes:read"],
  send_quote_email: ["quotes:write", "email:send"],
  convert_quote_to_invoice: ["quotes:write", "invoices:write"],
  create_invoice: ["invoices:write"],
  list_invoices: ["invoices:read"],
  send_invoice_email: ["invoices:write", "email:send"],
  record_payment: [],
  create_report: ["work_orders:write"],
  list_reports: ["work_orders:read"],
  get_schedule: ["work_orders:read"],
  assign_job_workers: ["work_orders:write"],
  list_team_profiles: ["work_orders:read"],
  list_leads: ["leads:read"],
  update_lead_status: ["leads:write"],
  update_lead: ["leads:write"],
};

export function requiredAgentToolScopes(tool: string): readonly ApiScope[] {
  const required = REQUIRED[tool];
  if (!required) throw new Error("Forbidden: unknown agent tool");
  return required;
}

export function assertAgentToolScopes(tool: string, scopes: readonly ApiScope[]): void {
  const required = requiredAgentToolScopes(tool);
  if (scopes.includes("admin")) return;
  const missing = required.find((scope) => !scopes.includes(scope));
  if (missing) throw new Error(`Forbidden: missing ${missing} scope`);
}
