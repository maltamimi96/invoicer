import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeOptionalEmail } from "./email";

describe("optional contact email", () => {
  it("trims and normalises a valid address", () => {
    expect(normalizeOptionalEmail("  Sophie@Example.TEST ")).toBe("sophie@example.test");
    expect(normalizeOptionalEmail("sales+roofing@updates.example.test")).toBe("sales+roofing@updates.example.test");
  });

  it("preserves omission and permits an explicit clear", () => {
    expect(normalizeOptionalEmail(undefined)).toBeUndefined();
    expect(normalizeOptionalEmail(null)).toBeNull();
    expect(normalizeOptionalEmail("   ")).toBeNull();
  });

  it.each([
    "not-an-email", "a@b", "a @b.com", "a@@b.com", "a@b..com", "a@b,com.test",
    "user@-host.test", "user@host-.test", ".user@example.test", "user..name@example.test",
    `${"a".repeat(250)}@b.com`,
  ])(
    "rejects malformed nonblank input %s",
    (value) => expect(() => normalizeOptionalEmail(value)).toThrow("Enter a valid email address"),
  );

  it("keeps all current lead and prospect edit adapters on the shared rule", () => {
    const sources = [
      "src/lib/actions/leads.ts",
      "src/lib/actions/prospects.ts",
      "src/lib/mcp/register-tools.ts",
      "src/lib/mcp/tools/prospects-tools.ts",
      "src/app/api/v1/agent/route.ts",
      "src/components/leads/lead-detail-client.tsx",
      "src/components/leads/leads-client.tsx",
      "src/components/prospects/prospect-detail.tsx",
    ];
    for (const source of sources) {
      expect(readFileSync(source, "utf8"), source).toContain("normalizeOptionalEmail");
    }
  });

  it("validates mixed lead patches before any status or contact write", () => {
    const action = readFileSync("src/lib/actions/leads.ts", "utf8");
    const start = action.indexOf("export async function updateLead(");
    const end = action.indexOf("// ── Tags", start);
    const updateLead = action.slice(start, end);

    expect(updateLead.indexOf("normalizeOptionalEmail")).toBeGreaterThan(-1);
    expect(updateLead.indexOf("normalizeOptionalEmail")).toBeLessThan(updateLead.indexOf("setLeadStage"));
    expect(updateLead.indexOf("normalizeOptionalEmail")).toBeLessThan(updateLead.indexOf(".update(fields)"));
  });
});
