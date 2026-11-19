import { describe, expect, it, vi } from "vitest";
import { executeGetInboundReviewTool, executeListInboundReviewsTool, executeResolveInboundIdentityIncompleteTool, registerInboundReviewTools } from "./inbound-reviews";
import type { McpContext } from "../context";
const id = "10000000-0000-4000-8000-000000000001";
function context(scopes: McpContext["scopes"] = ["inbound_reviews:read"]): McpContext {
  return { businessId: id, userId: id, keyId: id, scopes, sb: { rpc: vi.fn(async () => ({ data: [], error: null })) } };
}
describe("MCP inbound review tools", () => {
  it.each([["leads:read"], ["leads:write"], []].map(scopes => [scopes]))("ordinary lead scope never reads review data %#", async scopes => {
    const ctx = context(scopes as McpContext["scopes"]);
    expect(await executeListInboundReviewsTool(ctx)).toHaveProperty("isError", true);
    expect(ctx.sb.rpc).not.toHaveBeenCalled();
  });
  it.each([["admin"], ["inbound_reviews:read"]].map(scopes => [scopes]))("dedicated/admin scope invokes current-key wrapper %#", async scopes => {
    const ctx = context(scopes as McpContext["scopes"]);
    const result = await executeListInboundReviewsTool(ctx);
    expect(result).not.toHaveProperty("isError");
    expect(JSON.stringify(result)).toContain("Use resolve_inbound_identity_incomplete");
    expect(JSON.stringify(result)).toContain("conflicts remain read-only");
    expect(ctx.sb.rpc.mock.calls[0][0]).toBe("read_api_key_inbound_reviews_v1");
  });
  it("cookie context cannot construct a service client", async () => {
    const ctx = context(); delete ctx.keyId;
    const get = vi.fn(() => { throw new Error("must not construct"); });
    Object.defineProperty(ctx, "sb", { get });
    expect(await executeListInboundReviewsTool(ctx)).toHaveProperty("isError", true);
    expect(get).not.toHaveBeenCalled();
  });
  it("revoked/demoted/database errors are generic", async () => {
    const ctx = context(); ctx.sb.rpc.mockResolvedValue({ data: null, error: { message: "PII private@example.invalid" } });
    expect(await executeGetInboundReviewTool(ctx, id)).toEqual({ isError: true, content: [{ type: "text", text: "Error: Review unavailable" }] });
  });
  it("registers reads and the scoped resolver; an argument key cannot replace missing authenticated key", async () => {
    const handlers = new Map<string, Function>();
    registerInboundReviewTools((name, _description, _shape, handler) => { handlers.set(name, handler); });
    expect([...handlers.keys()]).toEqual(["list_inbound_reviews", "get_inbound_review", "resolve_inbound_identity_incomplete"]);
    const output = await handlers.get("list_inbound_reviews")!({ keyId: id }, { authInfo: { extra: { businessId: id, userId: id, scopes: ["admin"] } } });
    expect(output).toHaveProperty("isError", true);
  });
  it.each([["leads:write"], ["inbound_reviews:read"], []].map(scopes => [scopes]))("ordinary/read scope cannot resolve %#", async scopes => {
    const ctx = context(scopes as McpContext["scopes"]);
    expect(await executeResolveInboundIdentityIncompleteTool(ctx, {})).toHaveProperty("isError", true);
    expect(ctx.sb.rpc).not.toHaveBeenCalled();
  });
  it.each([["admin"], ["inbound_reviews:write"]].map(scopes => [scopes]))("dedicated/admin scope invokes the API-key resolver %#", async scopes => {
    const ctx = context(scopes as McpContext["scopes"]);
    ctx.sb.rpc.mockReturnValue({ single: vi.fn(async () => ({ data: {
      review_id: id, inbound_event_id: id, lead_id: id, correction_id: id, lifecycle_event_id: id, replayed: false,
    }, error: null })) });
    const output = await executeResolveInboundIdentityIncompleteTool(ctx, {
      reviewId: id, operationId: id, name: "Sam", email: "sam@example.test", phone: null,
    });
    expect(output).not.toHaveProperty("isError");
    expect(ctx.sb.rpc).toHaveBeenCalledWith("resolve_api_key_inbound_identity_incomplete_v1", {
      p_api_key_id: id, p_expected_business_id: id, p_review_id: id, p_operation_id: id,
      p_name: "Sam", p_email: "sam@example.test", p_phone: null,
    });
  });
  it("resolution errors are generic and never expose correction data", async () => {
    const ctx = context(["inbound_reviews:write"]);
    ctx.sb.rpc.mockReturnValue({ single: vi.fn(async () => ({ data: null, error: { message: "private@example.invalid" } })) });
    expect(await executeResolveInboundIdentityIncompleteTool(ctx, {
      reviewId: id, operationId: id, name: "Private Person", email: "private@example.invalid", phone: null,
    })).toEqual({ isError: true, content: [{ type: "text", text: "Error: Inbound review resolution unavailable" }] });
  });
});
