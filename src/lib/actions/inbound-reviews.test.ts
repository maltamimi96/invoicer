import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ create: vi.fn(), user: vi.fn(), business: vi.fn(), authorize: vi.fn(), list: vi.fn(), detail: vi.fn(), detailV2: vi.fn(), resolve: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mock.create }));
vi.mock("@/lib/auth", () => ({ getUser: mock.user }));
vi.mock("@/lib/active-business", () => ({ getActiveBizId: mock.business }));
vi.mock("@/lib/authz/business-action-server", () => ({ assertBusinessAction: mock.authorize }));
vi.mock("next/cache", () => ({ revalidatePath: mock.revalidate }));
vi.mock("@/lib/lifecycle/inbound-review-reads", () => ({ listInboundReviews: mock.list, getInboundReview: mock.detail, getInboundReviewDetailV2: mock.detailV2, REVIEW_UNAVAILABLE: "Review unavailable" }));
vi.mock("@/lib/lifecycle/inbound-review-resolution", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/lifecycle/inbound-review-resolution")>();
  return { ...actual, resolveInboundIdentityIncomplete: mock.resolve };
});
import { canReadInboundReviews, getInboundReviewDetail, getOpenInboundReview, listOpenInboundReviews, resolveIncompleteInboundReview } from "./inbound-reviews";
describe("session review read adapters", () => {
  beforeEach(() => {
    vi.resetAllMocks(); mock.create.mockResolvedValue({ marker: "session-client" });
    mock.user.mockResolvedValue({ id: "session-user" }); mock.business.mockResolvedValue("selected-business");
    mock.authorize.mockResolvedValue("owner"); mock.list.mockResolvedValue({ items: [], nextCursor: null });
    mock.detailV2.mockResolvedValue({ id: "review" });
    mock.resolve.mockResolvedValue({
      reviewId: "10000000-0000-4000-8000-000000000001",
      inboundEventId: "20000000-0000-4000-8000-000000000002",
      leadId: "30000000-0000-4000-8000-000000000003",
      correctionId: "40000000-0000-4000-8000-000000000004",
      lifecycleEventId: "50000000-0000-4000-8000-000000000005",
      replayed: false,
    });
  });
  it("derives actor/business and explicitly requires identity-conflict authority", async () => {
    await listOpenInboundReviews();
    expect(mock.authorize).toHaveBeenCalledWith({ marker: "session-client" }, "session-user", "selected-business", "identity_conflict");
    expect(mock.list).toHaveBeenCalledWith({ marker: "session-client" }, "selected-business", { limit: 25, cursor: undefined });
  });
  it("returns generic refusal without read when current actor is denied", async () => {
    mock.authorize.mockRejectedValue(new Error("internal role detail"));
    await expect(getOpenInboundReview("review")).rejects.toThrow(/^Review unavailable$/);
    expect(mock.detail).not.toHaveBeenCalled(); expect(await canReadInboundReviews()).toBe(false);
  });
  it("refuses missing session before business/role lookup", async () => {
    mock.user.mockRejectedValue(new Error("Unauthenticated"));
    await expect(listOpenInboundReviews()).rejects.toThrow(/^Review unavailable$/);
    expect(mock.business).not.toHaveBeenCalled(); expect(mock.list).not.toHaveBeenCalled();
  });
  it("sanitizes shared/database errors for externally callable read actions", async () => {
    mock.detail.mockRejectedValue(new Error("private@example.invalid"));
    await expect(getOpenInboundReview("review")).rejects.toThrow(/^Review unavailable$/);
  });
  it("uses the separate V2 detail reader", async () => {
    await getInboundReviewDetail("review");
    expect(mock.detailV2).toHaveBeenCalledWith({ marker: "session-client" }, "selected-business", "review");
  });
  it("authorizes before validating and resolving a correction", async () => {
    const input = {
      reviewId: "10000000-0000-4000-8000-000000000001",
      operationId: "60000000-0000-4000-8000-000000000006",
      name: "Sam", email: "sam@example.test", phone: null,
    };
    await expect(resolveIncompleteInboundReview(input)).resolves.toMatchObject({ ok: true });
    expect(mock.authorize.mock.invocationCallOrder[0]).toBeLessThan(mock.resolve.mock.invocationCallOrder[0]);
    expect(mock.resolve).toHaveBeenCalledWith({ marker: "session-client" }, "selected-business", input);
    expect(mock.revalidate).toHaveBeenCalledWith("/inbound-reviews");
    expect(mock.revalidate).toHaveBeenCalledWith("/inbound-reviews/10000000-0000-4000-8000-000000000001");
    expect(mock.revalidate).toHaveBeenCalledWith("/leads");
    expect(mock.revalidate).toHaveBeenCalledWith("/leads/30000000-0000-4000-8000-000000000003");
  });
  it("returns persistent field errors without calling the command", async () => {
    const result = await resolveIncompleteInboundReview({
      reviewId: "10000000-0000-4000-8000-000000000001",
      operationId: "60000000-0000-4000-8000-000000000006",
      name: "Sam", email: "bad", phone: null,
    });
    expect(result).toEqual({ ok: false, message: "Check the correction and try again.", fieldErrors: { email: "Enter a valid email or clear the field." } });
    expect(mock.resolve).not.toHaveBeenCalled();
  });
  it("denied role and command failure are generic with no mutation", async () => {
    mock.authorize.mockRejectedValueOnce(new Error("editor"));
    await expect(resolveIncompleteInboundReview({})).resolves.toEqual({ ok: false, message: "Inbound review resolution unavailable" });
    expect(mock.resolve).not.toHaveBeenCalled();
    mock.resolve.mockRejectedValueOnce(new Error("private database detail"));
    await expect(resolveIncompleteInboundReview({
      reviewId: "10000000-0000-4000-8000-000000000001",
      operationId: "60000000-0000-4000-8000-000000000006",
      name: "Sam", email: "sam@example.test", phone: null,
    })).resolves.toEqual({ ok: false, message: "Inbound review resolution unavailable" });
  });
});
