import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { auth, envelope, fakeInboundDb, receiptRow, LEAD } from "@/lib/lifecycle/inbound-enquiry-test-fixtures";
import { executeRecordInboundEnquiryTool, registerInboundEnquiryTools } from "./inbound-enquiry";
import type { ToolFn } from "./shared";
import type { McpContext } from "../context";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

function registered() {
  const entries: Array<{ name: string; shape: z.ZodRawShape; handler: Parameters<ToolFn>[3] }> = [];
  registerInboundEnquiryTools((name, _description, shape, handler) => { entries.push({ name, shape, handler }); });
  expect(entries).toHaveLength(1);
  expect(entries[0].name).toBe("record_inbound_enquiry");
  return entries[0];
}
const extra = (changes = {}) => ({ authInfo: { extra: { ...auth, ...changes } } });

describe("MCP source-bound inbound tool", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses the actual registration/context chain and returns the safe receipt", async () => {
    const fake = fakeInboundDb(receiptRow({ private_data: "DO NOT ECHO" }));
    vi.mocked(createAdminClient).mockReturnValue(fake.db as never);
    const tool = registered();
    const args = z.object(tool.shape).parse({ envelope });
    const result = await tool.handler(args, extra()) as { content: Array<{ text: string }>; isError?: boolean };
    expect(result.isError).not.toBe(true);
    expect(JSON.parse(result.content[0].text).receipt.leadId).toBe(LEAD);
    expect(result.content[0].text).not.toContain("DO NOT ECHO");
    expect(fake.rpc).toHaveBeenCalledOnce();
  });

  it.each([undefined, "legacy", "bad"])("does not let model keyId replace absent/invalid server key %s", async keyId => {
    const tool = registered();
    const args = z.object(tool.shape).parse({ envelope, keyId: auth.keyId, api_key_id: auth.keyId });
    const result = await tool.handler(args, extra({ keyId })) as { isError: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("Error: Inbound enquiry access denied");
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it.each([
    undefined, null, [], { ...envelope, metadata: { key_id: auth.keyId } },
    JSON.parse('{"externalEventId":"x","eventClass":"sales","__proto__":{"key_id":"forged"}}'),
    { ...envelope, constructor: "forged" }, { ...envelope, name: { actor_id: "forged" } },
  ])("preserves then rejects invalid/authority envelope %# without database access", async input => {
    const tool = registered();
    const args = z.object(tool.shape).parse({ envelope: input }) as { envelope: unknown };
    expect(args.envelope).toBe(input);
    const result = await tool.handler(args, extra()) as { isError: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("Error: Invalid inbound enquiry request");
    expect(createAdminClient).not.toHaveBeenCalled();
  });
  it("refuses missing scope before parsing or lazy database access", async () => {
    const fake = fakeInboundDb();
    const ctx = { ...auth, scopes: ["leads:read"], get sb() { return fake.createDb(); } } as McpContext;
    expect(await executeRecordInboundEnquiryTool(ctx, null)).toMatchObject({ isError: true });
    expect(fake.createDb).not.toHaveBeenCalled();
  });
  it("accepts admin scope and flags only a safe conflict receipt", async () => {
    const fake = fakeInboundDb(receiptRow({ outcome: "conflict", review_required: true, lead_id: null, private_data: "PRIVATE" }));
    const ctx = { ...auth, scopes: ["admin"], sb: fake.db } as McpContext;
    const result = await executeRecordInboundEnquiryTool(ctx, envelope);
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text).receipt.outcome).toBe("conflict");
    expect(result.content[0].text).not.toContain("PRIVATE");
  });
  it.each([false, true])("sanitizes database returned/rejected errors %s", async reject => {
    const fake = fakeInboundDb(null, { message: "PRIVATE", details: "PII", code: "XX000" }, reject);
    const result = await executeRecordInboundEnquiryTool({ ...auth, sb: fake.db }, envelope);
    expect(result).toEqual({ isError: true, content: [{ type: "text", text: "Error: Inbound enquiry command failed" }] });
    expect(fake.from).not.toHaveBeenCalled();
  });
});
