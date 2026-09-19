import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolFn } from "./shared";

const mocks = vi.hoisted(() => ({
  readState: vi.fn(),
  upsert: vi.fn(),
  sync: vi.fn(),
  createAdmin: vi.fn(),
}));

vi.mock("@/lib/plugins/sync", () => ({ syncPluginSideEffects: mocks.sync }));
vi.mock("@/lib/plugins/toggle-adapter", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/plugins/toggle-adapter")>();
  return { ...original, readPluginToggleState: mocks.readState };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdmin }));

import { registerPluginFormTools } from "./plugin-form-tools";

const admin = { from: vi.fn(() => ({ upsert: mocks.upsert })) };
let handler: (args: { plugin_id: string; enabled: boolean }, extra: unknown) => Promise<unknown>;
registerPluginFormTools(((name, _description, _shape, candidate) => {
  if (name === "set_plugin_enabled") handler = candidate;
}) as ToolFn);

const extra = (scopes: string[] = ["settings:write"]) => ({
  authInfo: { extra: { businessId: "biz-a", userId: "user-a", scopes } },
});

describe("MCP plugin toggle adapter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createAdmin.mockReturnValue(admin);
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.readState.mockResolvedValue({ jobs: false, scheduling: false, dashboard: true });
  });

  it("checks scope before touching business state", async () => {
    await expect(handler({ plugin_id: "scheduling", enabled: true }, extra([])))
      .rejects.toThrow(/settings:write/);
    expect(mocks.createAdmin).not.toHaveBeenCalled();
    expect(mocks.readState).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("returns an actionable dependency block without writing", async () => {
    const result = await handler({ plugin_id: "scheduling", enabled: true }, extra());
    expect(result).toMatchObject({ isError: true });
    expect(JSON.stringify(result)).toContain("Work Orders");
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("returns a truthful write-free noop", async () => {
    mocks.readState.mockResolvedValue({ jobs: true, scheduling: true });
    const result = await handler({ plugin_id: "scheduling", enabled: true }, extra()) as {
      content: Array<{ text: string }>;
    };
    expect(JSON.parse(result.content[0].text)).toEqual({
      plugin: "scheduling",
      enabled: true,
      unchanged: true,
    });
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("keeps successful response fields compatible and applies exactly once", async () => {
    mocks.readState.mockResolvedValue({ jobs: true, scheduling: false });
    const result = await handler({ plugin_id: "scheduling", enabled: true }, extra()) as {
      content: Array<{ text: string }>;
    };
    expect(JSON.parse(result.content[0].text)).toEqual({ plugin: "scheduling", enabled: true });
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ business_id: "biz-a", agent_id: "scheduling", enabled: true }),
      { onConflict: "business_id,agent_id" },
    );
    expect(mocks.sync).toHaveBeenCalledTimes(1);
    expect(mocks.sync).toHaveBeenCalledWith(admin, "biz-a", "scheduling", true);
  });

  it("fails closed on read errors and prototype-shaped ids", async () => {
    mocks.readState.mockRejectedValueOnce(new Error("read failed"));
    await expect(handler({ plugin_id: "scheduling", enabled: true }, extra())).rejects.toThrow("read failed");
    const result = await handler({ plugin_id: "constructor", enabled: true }, extra());
    expect(result).toMatchObject({ isError: true });
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
  });
});
