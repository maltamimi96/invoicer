import { describe, expect, it, vi } from "vitest";
import { createMcpLead, executeCreateLeadTool } from "./create-lead";
import type { McpContext } from "../context";

function context(data: unknown, error: unknown = null) {
  const from = vi.fn();
  const rpc = vi.fn(() => ({ single: vi.fn().mockResolvedValue({ data, error }) }));
  return {
    ctx: { businessId: "biz-a", userId: "user-a", scopes: ["leads:write"], sb: { rpc, from } } as McpContext,
    rpc,
    from,
  };
}

describe("MCP create lead adapter", () => {
  it("preserves the success envelope while returning only the safe receipt", async () => {
    const fake = context({
      id: "lead-1", business_id: "biz-a", name: "Sam", notes: "private note", source_refs: ["private-ref"],
    });
    await expect(createMcpLead(fake.ctx, { name: "Sam", phone: null }))
      .resolves.toEqual({ created: true, lead: { id: "lead-1", business_id: "biz-a" } });
    expect(fake.from).not.toHaveBeenCalled();
  });

  it.each([
    [null, null],
    [null, { message: "rpc failed" }],
  ])("never falls back to a plain insert on RPC/null failure %#", async (data, error) => {
    const fake = context(data, error);
    await expect(createMcpLead(fake.ctx, { name: "Sam" })).rejects.toThrow();
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("rejects malformed input before calling the RPC", async () => {
    const fake = context({ id: "lead-1", business_id: "biz-a" });
    await expect(createMcpLead(fake.ctx, { name: ["Sam"] })).rejects.toThrow(/name must be a string/i);
    expect(fake.rpc).not.toHaveBeenCalled();
    expect(fake.from).not.toHaveBeenCalled();
  });

  it.each([
    { name: "Sam", email: "not-an-email" },
    { name: "Sam", phone: "not-a-phone" },
  ])("rejects malformed contacts before calling the RPC: %#", async (input) => {
    const fake = context({ id: "lead-1", business_id: "biz-a" });
    await expect(createMcpLead(fake.ctx, input)).rejects.toThrow();
    expect(fake.rpc).not.toHaveBeenCalled();
  });

  it("requires leads:write authorization before validation or RPC access", async () => {
    const fake = context({ id: "lead-1", business_id: "biz-a" });
    const authorize = vi.fn(() => { throw new Error("missing leads:write"); });
    await expect(executeCreateLeadTool(fake.ctx, { name: "Sam" }, authorize))
      .rejects.toThrow("missing leads:write");
    expect(authorize).toHaveBeenCalledOnce();
    expect(fake.rpc).not.toHaveBeenCalled();
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("executes exactly one RPC after authorization and keeps the result shape", async () => {
    const fake = context({ id: "lead-1", business_id: "biz-a", name: "Sam" });
    const authorize = vi.fn();
    await expect(executeCreateLeadTool(fake.ctx, { name: "Sam" }, authorize)).resolves.toEqual({
      created: true,
      lead: { id: "lead-1", business_id: "biz-a" },
    });
    expect(authorize).toHaveBeenCalledOnce();
    expect(fake.rpc).toHaveBeenCalledOnce();
  });
});
