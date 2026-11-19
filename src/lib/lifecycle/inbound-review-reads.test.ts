import { describe, expect, it, vi } from "vitest";
import { getInboundReview, getInboundReviewDetailV2, listInboundReviews, getApiKeyInboundReview, getApiKeyInboundReviewDetailV2, listApiKeyInboundReviews, parseInboundReviewListInput, projectInboundReview, projectInboundReviewDetailV2, REVIEW_UNAVAILABLE } from "./inbound-review-reads";
const business = "10000000-0000-4000-8000-000000000001";
const id = "20000000-0000-4000-8000-000000000001";
const summary = { id, reviewType: "inbound_identity_incomplete", status: "open", createdAt: "2026-10-02T01:02:03.123456Z", reasonCode: "minimum_identity_incomplete", sourceCategory: "web", evidenceAvailable: true };
const detail = { ...summary, sourceNamespace: "web:synthetic", original: { name: "Synthetic", email: null, phone: null, subject: "<script>untrusted</script>", service: null, suburb: null } };
function db(data: unknown) { return { rpc: vi.fn(async () => ({ data, error: null })) }; }
describe("inbound review shared read projection", () => {
  it("projects only exact bounded fields and retains text as data", () => expect(projectInboundReview(detail, true)).toEqual(detail));
  it("preserves valid non-BMP Unicode up to SQL code-point bounds", () => {
    expect(projectInboundReview({ ...detail, original: { ...detail.original, name: "😀".repeat(200) } }, true).original?.name).toHaveLength(400);
  });
  it.each([null, [], "x", {}, { ...summary, details: { secret: true } }, { ...summary, status: "resolved" }, { ...summary, reviewType: "unrelated" }, { ...summary, reasonCode: "private" }, { ...summary, evidenceAvailable: false }, { ...summary, createdAt: "2026-02-30T01:02:03.123456Z" }, { ...summary, sourceCategory: "secret" }])("rejects malformed or widening summary %#", value => expect(() => projectInboundReview(value, false)).toThrow("Review unavailable"));
  it.each([
    { ...detail, actor: "private" }, { ...detail, original: { ...detail.original, campaign: "private" } },
    { ...detail, original: { ...detail.original, name: "😀".repeat(201) } },
    { ...detail, original: { ...detail.original, email: {} } }, { ...detail, original: null },
    { ...detail, sourceNamespace: "secret with spaces" },
  ])("rejects malformed detail %#", value => expect(() => projectInboundReview(value, true)).toThrow("Review unavailable"));
  it("returns an explicit safe evidence-unavailable detail", () => {
    const missing = { ...detail, sourceCategory: null, evidenceAvailable: false, sourceNamespace: null, original: null };
    expect(projectInboundReview(missing, true)).toEqual(missing);
  });
});
describe("bounded cursor and injected reads", () => {
  it.each([0, 51, 1.5, NaN, "25", null])("rejects invalid limit %s before RPC", async limit => {
    const client = db([]);
    await expect(listInboundReviews(client, business, { limit } as never)).rejects.toThrow("Review unavailable");
    expect(client.rpc).not.toHaveBeenCalled();
  });
  it.each(["", "x".repeat(513), "{}", "null", "[]", JSON.stringify({ v: 1, businessId: id, createdAt: summary.createdAt, id }), JSON.stringify({ v: 1, businessId: business, createdAt: summary.createdAt, id, extra: 1 })])("rejects invalid cursor before RPC %#", async cursor => {
    const client = db([]);
    await expect(listInboundReviews(client, business, { cursor })).rejects.toThrow("Review unavailable");
    expect(client.rpc).not.toHaveBeenCalled();
  });
  it("preserves microseconds in a business-bound next cursor and subsequent RPC", async () => {
    const newer = { ...summary, id: "20000000-0000-4000-8000-000000000002" };
    const client = db([newer, summary]);
    const page = await listInboundReviews(client, business, { limit: 1 });
    expect(page.items).toEqual([newer]);
    expect(JSON.parse(page.nextCursor!)).toEqual({ v: 1, businessId: business, createdAt: summary.createdAt, id: newer.id });
    const empty = db([]);
    await listInboundReviews(empty, business, { cursor: page.nextCursor! });
    expect(empty.rpc).toHaveBeenCalledWith("read_inbound_reviews_v1", { p_business_id: business, p_review_id: null, p_limit: 25, p_cursor: JSON.parse(page.nextCursor!) });
  });
  it.each([[], [summary]].map(data => [data]))("handles empty/final pages %#", async data => expect((await listInboundReviews(db(data), business)).nextCursor).toBeNull());
  it.each([[summary, summary], [summary, { ...summary, createdAt: "2026-10-02T01:02:03.123457Z" }], Array(27).fill(summary)].map(data => [data]))("refuses malformed ordering/count %#", async data => expect(listInboundReviews(db(data), business)).rejects.toThrow("Review unavailable"));
  it("refuses unknown input fields", () => expect(() => parseInboundReviewListInput(business, { status: "resolved" } as never)).toThrow("Review unavailable"));
  it("detail has an exact ID and generic absence/error", async () => {
    expect(await getInboundReview(db([detail]), business, id)).toEqual(detail);
    await expect(getInboundReview(db([]), business, id)).rejects.toThrow("Review unavailable");
    await expect(getInboundReview(db([{ ...detail, id: business }]), business, id)).rejects.toThrow("Review unavailable");
    await expect(getInboundReview({ rpc: async () => ({ data: null, error: { message: "private@example.invalid" } }) }, business, id)).rejects.toThrow(/^Review unavailable$/);
  });
  it.each([undefined, "legacy", ""])("keyless/legacy context never constructs a client (%s)", async keyId => {
    const lazy = vi.fn(() => db([]));
    await expect(listApiKeyInboundReviews(lazy, { businessId: business, userId: id, keyId })).rejects.toThrow("Review unavailable");
    expect(lazy).not.toHaveBeenCalled();
  });
  it("key wrapper receives only trusted key/business/actor and bounded read arguments", async () => {
    const client = db([detail]);
    await getApiKeyInboundReview(() => client, { businessId: business, userId: id, keyId: id }, id);
    expect(client.rpc).toHaveBeenCalledWith("read_api_key_inbound_reviews_v1", { p_business_id: business, p_actor_id: id, p_api_key_id: id, p_review_id: id, p_limit: 1, p_cursor: null });
  });
});

describe("separate resolved detail projection", () => {
  const openV2 = { ...detail, correction: null, resolution: null };
  const resolved = {
    ...detail,
    status: "resolved",
    correction: { name: "Corrected", email: "corrected@example.test", phone: null },
    resolution: {
      leadId: "30000000-0000-4000-8000-000000000001",
      correctionId: "40000000-0000-4000-8000-000000000001",
      lifecycleEventId: "50000000-0000-4000-8000-000000000001",
      resolvedAt: "2026-10-25T01:02:03.123456Z",
    },
  };
  it("keeps open V2 detail explicit and separate", () => expect(projectInboundReviewDetailV2(openV2)).toEqual(openV2));
  it("projects a bounded resolved correction and minimal linked-Lead result", () => {
    expect(projectInboundReviewDetailV2(resolved)).toEqual(resolved);
  });
  it.each([
    { ...resolved, reviewType: "inbound_identity_conflict" },
    { ...resolved, correction: null },
    { ...resolved, correction: { ...resolved.correction, email: "bad" } },
    { ...resolved, correction: { ...resolved.correction, phone: "0400 111 222" } },
    { ...resolved, resolution: { ...resolved.resolution, leadId: null } },
    { ...resolved, status: "dismissed" },
    { ...openV2, correction: resolved.correction },
  ])("rejects widened or inconsistent detail %#", value => {
    expect(() => projectInboundReviewDetailV2(value)).toThrow(REVIEW_UNAVAILABLE);
  });
  it("uses the new session and API-key detail RPCs without broadening open-only reads", async () => {
    const session = db([resolved]);
    await expect(getInboundReviewDetailV2(session, business, id)).resolves.toEqual(resolved);
    expect(session.rpc).toHaveBeenCalledWith("read_inbound_review_detail_v2", { p_business_id: business, p_review_id: id });
    const key = db([resolved]);
    await expect(getApiKeyInboundReviewDetailV2(() => key, { businessId: business, userId: id, keyId: id }, id)).resolves.toEqual(resolved);
    expect(key.rpc).toHaveBeenCalledWith("read_api_key_inbound_review_detail_v2", {
      p_api_key_id: id, p_business_id: business, p_actor_id: id, p_review_id: id,
    });
  });
});
