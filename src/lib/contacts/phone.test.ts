import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeOptionalPhone } from "./phone";

describe("optional contact phone", () => {
  it.each([
    [" 0400 000 000 ", "0400000000"],
    ["(02) 1234 5678", "0212345678"],
    ["13 12 34", "131234"],
    ["1300 123 456", "1300123456"],
    ["+61 455 502 000", "+61455502000"],
    ["+1 (415) 555-2671", "+14155552671"],
  ])("normalises formatting without inventing a country: %s", (input, expected) => {
    expect(normalizeOptionalPhone(input)).toBe(expected);
  });

  it("preserves omission and permits an explicit clear", () => {
    expect(normalizeOptionalPhone(undefined)).toBeUndefined();
    expect(normalizeOptionalPhone(null)).toBeNull();
    expect(normalizeOptionalPhone("   ")).toBeNull();
  });

  it.each([
    "not-a-phone", "+", "12345", "+0123456789", "+61+455502000", "(02 1234 5678",
    "02) 1234 5678", "04--55", "000000", "1234567890123456", "04.555.020.00",
  ])("rejects malformed or implausible nonblank input %s", (value) => {
    expect(() => normalizeOptionalPhone(value)).toThrow("Enter a valid phone number");
  });

  it("keeps every current lead and prospect edit adapter on the shared rule", () => {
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
      expect(readFileSync(source, "utf8"), source).toContain("normalizeOptionalPhone");
    }
  });

  it("validates mixed lead patches before any status or contact write", () => {
    const action = readFileSync("src/lib/actions/leads.ts", "utf8");
    const start = action.indexOf("export async function updateLead(");
    const end = action.indexOf("// ── Tags", start);
    const updateLead = action.slice(start, end);

    expect(updateLead.indexOf("normalizeOptionalPhone")).toBeGreaterThan(-1);
    expect(updateLead.indexOf("normalizeOptionalPhone")).toBeLessThan(updateLead.indexOf("setLeadStage"));
    expect(updateLead.indexOf("normalizeOptionalPhone")).toBeLessThan(updateLead.indexOf(".update(fields)"));
  });
});
