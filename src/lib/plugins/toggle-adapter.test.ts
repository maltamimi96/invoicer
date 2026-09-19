import { describe, expect, it, vi } from "vitest";
import { readPluginToggleState } from "./toggle-adapter";

function fakeStateClient(failingTable?: string) {
  const reads: string[] = [];
  const from = vi.fn((name: string) => {
    reads.push(name);
    const result = {
      data: name === "business_agent_installs" ? [] : null,
      error: name === failingTable ? new Error(`${name} unavailable`) : null,
    };
    const chain: Record<string, unknown> = {};
    Object.assign(chain, {
      select: vi.fn(() => chain),
      eq: vi.fn(() => name === "business_agent_installs" ? Promise.resolve(result) : chain),
      maybeSingle: vi.fn(() => Promise.resolve(result)),
    });
    return chain;
  });
  return { sb: { from }, reads };
}

describe("plugin toggle state adapter", () => {
  it("reads the install state and every authoritative legacy setting", async () => {
    const fake = fakeStateClient();
    await expect(readPluginToggleState(fake.sb, "biz-a")).resolves.toMatchObject({ dashboard: true });
    expect(fake.reads).toEqual([
      "business_agent_installs",
      "quoting_agent_settings",
      "onboarding_settings",
      "form_builder_settings",
      "automations_settings",
      "vault_settings",
    ]);
  });

  it.each(["business_agent_installs", "vault_settings"])(
    "fails closed when %s cannot be read",
    async (table) => {
      const fake = fakeStateClient(table);
      await expect(readPluginToggleState(fake.sb, "biz-a"))
        .rejects.toThrow("Unable to read current plugin state");
    },
  );
});
