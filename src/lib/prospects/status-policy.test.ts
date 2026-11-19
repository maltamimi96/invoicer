import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { assertProspectStatusPatchAllowed, isConvertedProspect } from "./status-policy";

describe("prospect conversion status policy", () => {
  it("locks both converted and lead-linked records", () => {
    expect(isConvertedProspect({ status: "converted", lead_id: "lead-a" })).toBe(true);
    expect(isConvertedProspect({ status: "contacted", lead_id: "lead-a" })).toBe(true);
    expect(() => assertProspectStatusPatchAllowed({ status: "converted", lead_id: "lead-a" }, "new"))
      .toThrow("cannot return");
    expect(() => assertProspectStatusPatchAllowed({ status: "contacted", lead_id: "lead-a" }, "qualified"))
      .toThrow("cannot return");
  });

  it("permits contact-field-only edits and an unchanged converted status", () => {
    expect(() => assertProspectStatusPatchAllowed({ status: "converted", lead_id: "lead-a" }, undefined)).not.toThrow();
    expect(() => assertProspectStatusPatchAllowed({ status: "converted", lead_id: "lead-a" }, "converted")).not.toThrow();
  });

  it("rejects manually selecting converted before a Lead exists", () => {
    expect(() => assertProspectStatusPatchAllowed({ status: "qualified", lead_id: null }, "converted"))
      .toThrow("Convert to lead");
    expect(() => assertProspectStatusPatchAllowed({ status: "qualified", lead_id: null }, "contacted")).not.toThrow();
  });

  it("keeps every application writer on the shared guard", () => {
    const action = readFileSync("src/lib/actions/prospects.ts", "utf8");
    const mcp = readFileSync("src/lib/mcp/tools/prospects-tools.ts", "utf8");
    const ui = readFileSync("src/components/prospects/prospect-detail.tsx", "utf8");

    expect(action).toContain("assertProspectStatusPatchAllowed(current, patch.status)");
    expect(mcp).toContain("assertProspectStatusPatchAllowed(current, rest.status)");
    expect(ui).toContain("disabled={converted}");
  });

  it("declares database guards for provenance, tenant ownership and immutability", () => {
    const sql = readFileSync("supabase/migrations/20261024090000_prospect_conversion_invariants.sql", "utf8");

    expect(sql).toContain("NEW.status = 'converted' AND NEW.lead_id IS NULL");
    expect(sql).toContain("l.id=NEW.lead_id AND l.business_id=NEW.business_id");
    expect(sql).toContain("NEW.lead_id IS DISTINCT FROM OLD.lead_id");
    expect(sql).toContain("FOREIGN KEY (lead_id,business_id)");
    expect(sql).toContain("REFERENCES public.leads(id,business_id)");
    expect(sql).not.toContain("SECURITY DEFINER");
    expect(sql).toContain("UPDATE OF business_id,status,lead_id ON public.prospects");
  });
});
