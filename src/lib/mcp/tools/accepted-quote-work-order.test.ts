import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { ToolFn } from "./shared";
import type { McpContext } from "../context";
import { executeCreateWorkOrderFromAcceptedQuote, registerAcceptedQuoteWorkOrderTools } from "./accepted-quote-work-order";

function fakeDb(row: Record<string, unknown>) {
  const single = vi.fn().mockResolvedValue({ data: row, error: null });
  const rpc = vi.fn(() => ({ single }));
  return { db: { rpc }, rpc };
}

function registered() {
  const entries: Array<{ name: string; shape: z.ZodRawShape; handler: Parameters<ToolFn>[3] }> = [];
  registerAcceptedQuoteWorkOrderTools((name, _description, shape, handler) => entries.push({ name, shape, handler }));
  expect(entries).toHaveLength(1);
  return entries[0];
}

describe("accepted-quote work-order MCP parity", () => {
  it("registers one UUID-bound tool", () => {
    const tool = registered();
    expect(tool.name).toBe("create_work_order_from_accepted_quote");
    expect(z.object(tool.shape).safeParse({ quote_id: "not-a-uuid" }).success).toBe(false);
  });

  it("requires both quote and work-order write scopes before database access", async () => {
    let accessed = false;
    const ctx = {
      businessId: "biz-a", userId: "editor-a", scopes: ["quotes:write"],
      get sb() { accessed = true; return {}; },
    } as McpContext;
    await expect(executeCreateWorkOrderFromAcceptedQuote(ctx, "quote-a")).rejects.toThrow(/work_orders:write/);
    expect(accessed).toBe(false);
  });

  it("uses the shared command and returns only the safe receipt", async () => {
    const fake = fakeDb({
      quote_id: "quote-a", work_order_id: "work-order-a", work_order_number: "WO-0042",
      lead_id: "lead-a", customer_id: "customer-a", already_created: false,
      secret: "never echo",
    });
    const result = await executeCreateWorkOrderFromAcceptedQuote({
      businessId: "biz-a", userId: "editor-a", scopes: ["quotes:write", "work_orders:write"], sb: fake.db,
    } as McpContext, "quote-a");
    const body = result.content[0].text;
    expect(JSON.parse(body)).toEqual({
      created: true, quote_id: "quote-a", work_order_id: "work-order-a",
      work_order_number: "WO-0042", lead_id: "lead-a", customer_id: "customer-a",
    });
    expect(body).not.toContain("never echo");
    expect(fake.rpc).toHaveBeenCalledWith("create_work_order_from_accepted_quote_v1", {
      p_business_id: "biz-a", p_quote_id: "quote-a", p_actor_id: "editor-a",
    });
  });
});
