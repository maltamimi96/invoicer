import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("Lead webhook MCP registration contract", () => {
  it("requires settings scopes and the shared live-role management boundary", () => {
    const source = readFileSync(resolve(process.cwd(), "src/lib/mcp/tools/lead-webhook-tools.ts"), "utf8");
    const registry = readFileSync(resolve(process.cwd(), "src/lib/mcp/register-tools.ts"), "utf8");
    expect(source).toContain('assertScope(ctx, "settings:read")');
    expect(source).toContain('assertScope(ctx, "settings:write")');
    expect(source).toContain("readLeadWebhookDeliveries(");
    expect(source).toContain("retryLeadWebhookDelivery(");
    expect(registry).toContain("registerLeadWebhookTools(tool)");
  });
});
