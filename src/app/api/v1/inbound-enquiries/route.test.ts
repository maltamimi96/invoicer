import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { authenticateApiKey } from "@/lib/api-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { executeRecordInboundEnquiryTool } from "@/lib/mcp/tools/inbound-enquiry";
import { auth, envelope, fakeInboundDb, receiptRow, LEAD } from "@/lib/lifecycle/inbound-enquiry-test-fixtures";
import { POST } from "./route";

vi.mock("@/lib/api-auth", async original => ({ ...await original<typeof import("@/lib/api-auth")>(), authenticateApiKey: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const request = (input: unknown = envelope, raw = false) => new NextRequest("http://synthetic.invalid/api/v1/inbound-enquiries", {
  method: "POST", headers: { "content-type": "application/json" }, body: raw ? input as string : JSON.stringify(input),
});
async function response(input: unknown = envelope, raw = false) {
  const result = await POST(request(input, raw));
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(result.headers.get("content-type")).toContain("application/json");
  return { status: result.status, body: await result.json() };
}

describe("POST source-bound inbound enquiries", () => {
  beforeEach(() => {
    vi.clearAllMocks(); vi.mocked(authenticateApiKey).mockResolvedValue({ ...auth });
    vi.mocked(createAdminClient).mockReturnValue(fakeInboundDb().db as never);
  });
  it.each(["unauthenticated", "scope", "legacy"])("refuses %s without reading body", async kind => {
    vi.mocked(authenticateApiKey).mockResolvedValue(kind === "unauthenticated" ? null : { ...auth, ...(kind === "scope" ? { scopes: ["leads:read"] } : { keyId: "legacy" }) });
    const req = request("{bad", true);
    const result = await POST(req);
    expect(result.status).toBe(kind === "unauthenticated" ? 401 : 403);
    expect(req.bodyUsed).toBe(false);
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(result.headers.get("cache-control")).toBe("private, no-store");
  });
  it.each([null, [], { ...envelope, key_id: auth.keyId }, { ...envelope, name: [] }])("invalid envelope %# makes no command attempt", async input => {
    expect((await response(input)).status).toBe(400);
    expect(createAdminClient).not.toHaveBeenCalled();
  });
  it("invalid JSON makes no command attempt", async () => {
    expect((await response("{bad", true)).status).toBe(400);
    expect(createAdminClient).not.toHaveBeenCalled();
  });
  it("caps actual body bytes before parsing", async () => {
    expect((await response(" ".repeat(32769), true)).status).toBe(413);
    expect(createAdminClient).not.toHaveBeenCalled();
  });
  it("returns safe JSON on an unexpected authentication exception", async () => {
    vi.mocked(authenticateApiKey).mockRejectedValue(new Error("PRIVATE CREDENTIAL"));
    expect(await response()).toEqual({ status: 500, body: { error: "Inbound enquiry command failed" } });
  });
  it.each([
    ["created", false, false, LEAD, 201], ["created", true, false, LEAD, 200],
    ["continued", false, false, LEAD, 200], ["review_required", false, true, null, 200],
    ["non_sales", false, false, null, 200], ["conflict", false, true, null, 409],
  ])("REST/MCP share RPC and receipt for %s replay=%s", async (outcome, replayed, reviewRequired, leadId, status) => {
    const data = receiptRow({ outcome, replayed, review_required: reviewRequired, lead_id: leadId, extra: "PRIVATE" });
    const rest = fakeInboundDb(data), mcp = fakeInboundDb(data);
    vi.mocked(createAdminClient).mockReturnValue(rest.db as never);
    vi.mocked(authenticateApiKey).mockResolvedValue({ ...auth, scopes: ["admin"] });
    const actual = await response();
    const toolResult = await executeRecordInboundEnquiryTool({ ...auth, scopes: ["admin"], sb: mcp.db }, envelope);
    expect(actual.status).toBe(status);
    expect(actual.body).toEqual(JSON.parse(toolResult.content[0].text));
    expect(rest.rpc.mock.calls).toEqual(mcp.rpc.mock.calls);
    expect(rest.rpc).toHaveBeenCalledOnce(); expect(mcp.rpc).toHaveBeenCalledOnce();
    expect(rest.from).not.toHaveBeenCalled(); expect(mcp.from).not.toHaveBeenCalled();
    expect(toolResult.isError === true).toBe(outcome === "conflict");
    expect(JSON.stringify(actual.body)).not.toContain("PRIVATE");
  });
  it.each([["42501", 403], ["P0002", 500], ["XX000", 500]])("sanitizes current authorization/database error %s", async (code, status) => {
    vi.mocked(createAdminClient).mockReturnValue(fakeInboundDb(null, { code, message: "PRIVATE", details: "PII" }).db as never);
    const result = await response();
    expect(result.status).toBe(status); expect(JSON.stringify(result)).not.toMatch(/PRIVATE|PII/);
  });
});
