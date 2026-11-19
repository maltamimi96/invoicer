import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseInboundEnquiryEnvelope } from "@/lib/lifecycle/inbound-enquiry-envelope";

describe("lead and prospect contact write boundaries", () => {
  it("normalizes manual Lead creation before session/database access", () => {
    const source = readFileSync("src/lib/actions/leads.ts", "utf8");
    const start = source.indexOf("export async function createLead(");
    const end = source.indexOf("export async function updateLeadStatus", start);
    const body = source.slice(start, end);
    expect(body.indexOf("normalizeContactInput(payload)")).toBeGreaterThan(-1);
    expect(body.indexOf("normalizeContactInput(payload)")).toBeLessThan(body.indexOf("createClient()"));
    expect(body).toContain("p_email:         contacts.email ?? null");
    expect(body).toContain("p_phone:         contacts.phone ?? null");
  });

  it("normalizes every Prospect create/import row before database access", () => {
    const source = readFileSync("src/lib/actions/prospects.ts", "utf8");
    const createStart = source.indexOf("export async function createProspect(");
    const createEnd = source.indexOf("export async function updateProspect", createStart);
    const create = source.slice(createStart, createEnd);
    expect(create.indexOf("normalizeContactInput(input)")).toBeLessThan(create.indexOf("ctx()"));

    const importStart = source.indexOf("export async function importProspects(");
    const importEnd = source.indexOf("export async function bulkUpdateProspects", importStart);
    const bulk = source.slice(importStart, importEnd);
    expect(bulk.indexOf("rows.map((row) => ({ row, contacts: normalizeContactInput(row) }))"))
      .toBeLessThan(bulk.indexOf("ctx()"));
  });

  it("keeps MCP Prospect create/import on the shared contact normalizer", () => {
    const source = readFileSync("src/lib/mcp/tools/prospects-tools.ts", "utf8");
    expect(source).toContain("const contacts = normalizeContactInput(p)");
    expect(source).toContain("email: contacts.email ?? null");
    expect(source).toContain("phone: contacts.phone ?? null");
  });

  it("keeps malformed or incomplete canonical inbound identity reviewable", () => {
    expect(parseInboundEnquiryEnvelope({
      externalEventId: "missing-contact", eventClass: "sales", name: "Sam",
    }).identityState).toBe("incomplete");
    expect(parseInboundEnquiryEnvelope({
      externalEventId: "invalid-contact", eventClass: "sales", name: "Sam", email: "not-an-email",
    }).identityState).toBe("invalid");
  });

  it("routes cookie and MCP Lead deletion through the shared invariant check", () => {
    const actions = readFileSync("src/lib/actions/leads.ts", "utf8");
    expect(actions).toContain("deleteLeadRecord(supabase, businessId, id)");
    expect(actions).toContain("getLinkedProspectLeadIds");
    expect(readFileSync("src/lib/mcp/register-tools.ts", "utf8")).toContain("deleteLeadRecord(ctx.sb, ctx.businessId, args.lead_id)");
    expect(readFileSync("src/components/leads/lead-detail-client.tsx", "utf8")).toContain("disabled={!!deletionBlockReason}");
  });

  it("keeps create/import validation errors persistent in the open form", () => {
    for (const source of [
      "src/components/leads/leads-client.tsx",
      "src/components/prospects/prospects-view.tsx",
      "src/components/prospects/prospects-import.tsx",
    ]) {
      expect(readFileSync(source, "utf8"), source).toContain('role="alert"');
    }
  });

  it("associates every touched Lead create field with an accessible label", () => {
    const source = readFileSync("src/components/leads/leads-client.tsx", "utf8");
    for (const id of ["name", "phone", "email", "suburb", "service", "property-type", "timing", "source", "notes"]) {
      expect(source).toContain(`htmlFor="new-lead-${id}"`);
      expect(source).toContain(`id="new-lead-${id}"`);
    }
  });

  it("keeps Lead contact facts readable and edit errors persistent on narrow web viewports", () => {
    const source = readFileSync("src/components/leads/lead-detail-client.tsx", "utf8");
    expect(source).toContain('grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3');
    expect(source).toContain('contactError && <p role="alert"');
    expect(source).toContain("setContactError(message)");
  });
});
