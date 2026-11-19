import { describe, expect, it } from "vitest";
import { assertAgentToolScopes, requiredAgentToolScopes } from "./agent-tool-scopes";

describe("legacy API agent tool scopes", () => {
  it("requires domain write scopes before lead, quote and invoice tools", () => {
    expect(requiredAgentToolScopes("update_lead")).toEqual(["leads:write"]);
    expect(requiredAgentToolScopes("create_quote")).toEqual(["quotes:write"]);
    expect(requiredAgentToolScopes("create_invoice")).toEqual(["invoices:write"]);
    expect(() => assertAgentToolScopes("create_quote", ["agent:access"])).toThrow("quotes:write");
  });

  it("requires email scope for sends and both domains for conversion", () => {
    expect(() => assertAgentToolScopes("send_quote_email", ["quotes:write"])).toThrow("email:send");
    expect(() => assertAgentToolScopes("convert_quote_to_invoice", ["quotes:write"])).toThrow("invoices:write");
    expect(() => assertAgentToolScopes("convert_quote_to_invoice", ["quotes:write", "invoices:write"])).not.toThrow();
  });

  it("enumerates every offered tool and rejects unknown tools", () => {
    const offered = [
      "search_customers", "create_customer", "get_customer_details", "search_products",
      "create_work_order", "list_work_orders", "create_quote", "list_quotes",
      "send_quote_email", "convert_quote_to_invoice", "create_invoice", "list_invoices",
      "send_invoice_email", "record_payment", "create_report", "list_reports", "get_schedule",
      "assign_job_workers", "list_team_profiles", "list_leads", "update_lead_status", "update_lead",
    ];
    for (const tool of offered) expect(() => requiredAgentToolScopes(tool)).not.toThrow();
    expect(() => requiredAgentToolScopes("future_unreviewed_tool")).toThrow("unknown agent tool");
    expect(() => assertAgentToolScopes("future_unreviewed_tool", ["admin"])).toThrow("unknown agent tool");
    expect(() => assertAgentToolScopes("create_invoice", ["admin"])).not.toThrow();
  });
});
