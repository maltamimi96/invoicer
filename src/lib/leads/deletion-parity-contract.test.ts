import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("lead and prospect deletion guard parity", () => {
  it("shows the specific lead protection reason in list and detail", () => {
    const listPage = read("src/app/(dashboard)/leads/page.tsx");
    const listClient = read("src/components/leads/leads-client.tsx");
    const detailPage = read("src/app/(dashboard)/leads/[id]/page.tsx");
    const detailClient = read("src/components/leads/lead-detail-client.tsx");
    expect(listPage).toContain("leadDeletionProtectionMessage");
    expect(listClient).toContain("deletionProtection[id]");
    expect(listClient).toContain("deletionBlockReason: (id) => deletionProtection[id] ?? null");
    const actions = read("src/components/leads/lead-actions.tsx");
    expect(actions).toContain("disabled={!!deleteBlockReason}");
    expect(actions).toContain("{deleteBlockReason}</p>");
    expect(detailPage).toContain("leadDeletionProtectionMessage(lead");
    expect(detailClient).toContain("disabled={!!deletionBlockReason}");
    expect(detailClient).toContain("{deletionBlockReason}</p>");
  });

  it("uses the shared converted-prospect guard in actions and MCP", () => {
    const actions = read("src/lib/actions/prospects.ts");
    const tools = read("src/lib/mcp/tools/prospects-tools.ts");
    expect(actions.match(/deleteProspectRecords\(/g)).toHaveLength(2);
    expect(tools.match(/deleteProspectRecords\(/g)).toHaveLength(2);
    expect(read("src/components/prospects/prospect-detail.tsx")).toContain("isPending || converted");
    expect(read("src/components/prospects/prospects-view.tsx")).toContain("isPending || selectedIncludesConverted");
  });

  it("does not describe the web inbound review route as read-only", () => {
    const page = read("src/app/(dashboard)/leads/page.tsx");
    expect(page).toContain(">Inbound reviews</Link>");
    expect(page).not.toContain("Inbound reviews (read-only)");
  });
});
