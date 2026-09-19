import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readState: vi.fn(),
  adminUpsert: vi.fn(),
  sync: vi.fn(),
  revalidatePath: vi.fn(),
  events: [] as string[],
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath, revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getUser: async () => { mocks.events.push("user"); return { id: "owner-a" }; } }));
vi.mock("@/lib/active-business", () => ({ getActiveBizId: async () => { mocks.events.push("business"); return "biz-a"; } }));
vi.mock("@/lib/plugins/sync", () => ({ syncPluginSideEffects: mocks.sync }));
vi.mock("@/lib/plugins/toggle-adapter", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/plugins/toggle-adapter")>();
  return { ...original, readPluginToggleState: mocks.readState };
});

const ownerQuery = () => {
  const chain: Record<string, unknown> = {};
  Object.assign(chain, {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    single: vi.fn(async () => ({ data: { user_id: "owner-a" }, error: null })),
    maybeSingle: vi.fn(async () => ({ data: null, error: null })),
  });
  return chain;
};
const session = { from: vi.fn(() => ownerQuery()) };
const admin = {
  from: vi.fn(() => ({ upsert: mocks.adminUpsert })),
};

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin }));

import { setPluginEnabled } from "./plugins";

describe("web plugin toggle adapter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.events.length = 0;
    mocks.readState.mockImplementation(async () => {
      mocks.events.push("state");
      return { jobs: false, scheduling: false, dashboard: true };
    });
    mocks.adminUpsert.mockResolvedValue({ error: null });
  });

  it("authorizes and resolves active business before state planning, then blocks without writes", async () => {
    await expect(setPluginEnabled("scheduling", true)).rejects.toThrow(/Work Orders/);
    expect(mocks.events).toEqual(["user", "business", "user", "state"]);
    expect(mocks.adminUpsert).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("makes unchanged optional requests write-free", async () => {
    mocks.readState.mockResolvedValue({ jobs: true, scheduling: true });
    await expect(setPluginEnabled("scheduling", true)).resolves.toBeUndefined();
    expect(mocks.adminUpsert).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("applies one eligible change and runs the existing sync and revalidations", async () => {
    mocks.readState.mockResolvedValue({ jobs: true, scheduling: false });
    await expect(setPluginEnabled("scheduling", true)).resolves.toBeUndefined();
    expect(mocks.adminUpsert).toHaveBeenCalledTimes(1);
    expect(mocks.adminUpsert).toHaveBeenCalledWith(
      expect.objectContaining({ business_id: "biz-a", agent_id: "scheduling", enabled: true }),
      { onConflict: "business_id,agent_id" },
    );
    expect(mocks.sync).toHaveBeenCalledTimes(1);
    expect(mocks.sync).toHaveBeenCalledWith(admin, "biz-a", "scheduling", true);
    expect(mocks.revalidatePath.mock.calls).toEqual([["/agents"], ["/", "layout"]]);
  });

  it("fails closed on state-read errors and prototype-shaped ids", async () => {
    mocks.readState.mockRejectedValueOnce(new Error("read failed"));
    await expect(setPluginEnabled("scheduling", true)).rejects.toThrow("read failed");
    await expect(setPluginEnabled("__proto__", true)).rejects.toThrow(/Unknown plugin/);
    expect(mocks.adminUpsert).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});
