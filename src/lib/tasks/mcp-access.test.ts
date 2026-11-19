import { describe, expect, it, vi } from "vitest";
import type { McpContext } from "@/lib/mcp/context";
import { assertMcpLeadTaskWrite, assertMcpTaskMutation, mcpMayReadLeadTasks } from "./mcp-access";

function fakeContext(options: { role?: string; owner?: boolean; relatedLeadId?: string | null }) {
  const maybeSingle = vi.fn(async () => ({
    data: { related_lead_id: options.relatedLeadId ?? null },
    error: null,
  }));
  const memberSingle = vi.fn(async () => ({
    data: options.role ? { role: options.role } : null,
    error: null,
  }));
  const businessSingle = vi.fn(async () => ({
    data: { user_id: options.owner ? "actor" : "another-user" },
    error: null,
  }));
  const db = {
    from: vi.fn((table: string) => {
      if (table === "tasks") {
        const chain = { select: vi.fn(), eq: vi.fn(), maybeSingle };
        chain.select.mockReturnValue(chain);
        chain.eq.mockReturnValue(chain);
        return chain;
      }
      const chain = { select: vi.fn(), eq: vi.fn(), maybeSingle: table === "businesses" ? businessSingle : memberSingle };
      chain.select.mockReturnValue(chain);
      chain.eq.mockReturnValue(chain);
      return chain;
    }),
  };
  return { businessId: "biz", userId: "actor", scopes: ["tasks:write"], sb: db } as unknown as McpContext;
}

describe("MCP Lead task service-role gate", () => {
  it.each(["admin", "editor"])("allows active %s actors", async (role) => {
    await expect(assertMcpLeadTaskWrite(fakeContext({ role }))).resolves.toBeUndefined();
  });

  it("allows the business owner", async () => {
    await expect(assertMcpLeadTaskWrite(fakeContext({ owner: true }))).resolves.toBeUndefined();
  });

  it.each(["viewer", "worker"])("rejects %s actors", async (role) => {
    await expect(assertMcpLeadTaskWrite(fakeContext({ role }))).rejects.toThrow("Forbidden");
  });

  it("allows viewer reads but tells the MCP adapter to filter worker reads", async () => {
    await expect(mcpMayReadLeadTasks(fakeContext({ role: "viewer" }))).resolves.toBe(true);
    await expect(mcpMayReadLeadTasks(fakeContext({ role: "worker" }))).resolves.toBe(false);
  });

  it("gates an existing linked task even when the patch omits the Lead", async () => {
    await expect(assertMcpTaskMutation(fakeContext({ role: "viewer", relatedLeadId: "lead" }), "task"))
      .rejects.toThrow("Forbidden");
  });

  it("does not broaden service-role checks for ordinary tasks", async () => {
    await expect(assertMcpTaskMutation(fakeContext({ role: "viewer", relatedLeadId: null }), "task"))
      .resolves.toBeUndefined();
  });

  it("gates attempts to link an ordinary task", async () => {
    await expect(assertMcpTaskMutation(fakeContext({ role: "worker", relatedLeadId: null }), "task", "lead"))
      .rejects.toThrow("Forbidden");
  });
});
