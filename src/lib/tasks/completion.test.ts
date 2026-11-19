import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: vi.fn(), biz: vi.fn(), client: vi.fn(), revalidate: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getUser: mocks.user }));
vi.mock("@/lib/active-business", () => ({ getActiveBizId: mocks.biz }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { setFollowUpCompletion } from "@/lib/actions/tasks";

const id = "a5a1368e-6774-49c3-9dca-1dda7e4639eb";
const query = { update: vi.fn(), eq: vi.fn(), not: vi.fn(), select: vi.fn(), single: vi.fn() };
beforeEach(() => {
  vi.clearAllMocks();
  for (const method of [query.update, query.eq, query.not, query.select]) method.mockReturnValue(query);
  mocks.user.mockResolvedValue({ id: "owner" });
  mocks.biz.mockResolvedValue("demo-business");
  mocks.client.mockResolvedValue({ from: vi.fn().mockReturnValue(query) });
  query.single.mockResolvedValue({ data: { id, related_lead_id: "demo-lead", status: "done" }, error: null });
});
describe("follow-up completion action", () => {
  it.each([[true, "done"], [false, "todo"]])("sets explicit completion %s without overwriting other fields", async (completed, status) => {
    await setFollowUpCompletion({ id, completed: completed as boolean });
    expect(query.update).toHaveBeenCalledWith({ status });
    expect(query.eq).toHaveBeenCalledWith("business_id", "demo-business");
    expect(query.eq).toHaveBeenCalledWith("id", id);
    expect(query.not).toHaveBeenCalledWith("related_lead_id", "is", null);
    expect(mocks.revalidate).toHaveBeenCalledWith("/tasks");
    expect(mocks.revalidate).toHaveBeenCalledWith("/leads");
    expect(mocks.revalidate).toHaveBeenCalledWith("/leads/demo-lead");
  });
  it("rejects denied or missing rows without reporting success", async () => {
    query.single.mockResolvedValue({ data: null, error: { message: "denied" } });
    await expect(setFollowUpCompletion({ id, completed: true })).rejects.toThrow("Could not update");
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("requires authentication", async () => {
    mocks.user.mockRejectedValue(new Error("Unauthorized"));
    await expect(setFollowUpCompletion({ id, completed: true })).rejects.toThrow("Unauthorized");
    expect(query.update).not.toHaveBeenCalled();
  });
  it("rejects invalid identifiers before database access", async () => {
    await expect(setFollowUpCompletion({ id: "bad", completed: true })).rejects.toThrow();
    expect(mocks.client).not.toHaveBeenCalled();
  });
});
