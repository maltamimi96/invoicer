import { describe, expect, it, vi } from "vitest";
import { planPluginChange } from "./change-plan";
import { executePluginToggle } from "./toggle-adapter";
import { PLUGIN_REGISTRY } from "./registry";

const state = (overrides: Record<string, boolean> = {}) => Object.fromEntries(
  PLUGIN_REGISTRY.map((plugin) => [plugin.id, overrides[plugin.id] ?? plugin.defaultEnabled]),
);

describe("plugin change planner", () => {
  it("blocks scheduling enablement until Work Orders is enabled", () => {
    const plan = planPluginChange("scheduling", true, state({ scheduling: false, jobs: false }));
    expect(plan).toMatchObject({
      kind: "blocked",
      reason: "missing_requirements",
      blockers: [{ id: "jobs", name: "Work Orders" }],
    });
  });

  it("applies scheduling enablement exactly once when Work Orders is enabled", async () => {
    const apply = vi.fn(async () => undefined);
    const plan = await executePluginToggle({
      pluginId: "scheduling",
      enabled: true,
      authorize: () => undefined,
      readState: async () => state({ scheduling: false, jobs: true }),
      apply,
    });
    expect(plan.kind).toBe("apply");
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith("scheduling", true);
  });

  it("orders every enabled direct Work Orders dependent by registry order", () => {
    const plan = planPluginChange("jobs", false, state({ jobs: true, scheduling: true, "recurring-jobs": true }));
    expect(plan).toMatchObject({
      kind: "blocked",
      reason: "enabled_dependents",
      blockers: [
        { id: "scheduling", name: "Schedule" },
        { id: "recurring-jobs", name: "Recurring jobs" },
      ],
    });
  });

  it("applies Work Orders disablement after direct dependents are disabled", () => {
    expect(planPluginChange("jobs", false, state({
      jobs: true,
      scheduling: false,
      "recurring-jobs": false,
    })).kind).toBe("apply");
  });

  it.each(["missing", "__proto__", "constructor", "toString", ""])(
    "blocks unknown or malformed id %j",
    (pluginId) => {
      expect(planPluginChange(pluginId, true, state())).toMatchObject({
        kind: "blocked",
        reason: "unknown_plugin",
        plugin: { id: pluginId },
      });
    },
  );

  it("blocks core changes but treats an unchanged core true request as a noop", () => {
    expect(planPluginChange("dashboard", false, state())).toMatchObject({ kind: "blocked", reason: "immutable_core" });
    expect(planPluginChange("dashboard", true, state())).toMatchObject({ kind: "noop", enabled: true });
  });

  it("treats an unchanged optional request as a write-free noop", async () => {
    const apply = vi.fn(async () => undefined);
    const plan = await executePluginToggle({
      pluginId: "scheduling",
      enabled: true,
      authorize: () => undefined,
      readState: async () => state({ scheduling: true }),
      apply,
    });
    expect(plan.kind).toBe("noop");
    expect(apply).not.toHaveBeenCalled();
  });

  it("is deterministic and does not mutate the enabled map", () => {
    const current = Object.freeze(state({ jobs: false, scheduling: false }));
    const before = JSON.stringify(current);
    const first = planPluginChange("scheduling", true, current);
    const second = planPluginChange("scheduling", true, current);
    expect(second).toEqual(first);
    expect(JSON.stringify(current)).toBe(before);
  });

  it("fails closed if a registry entry declares an unknown requirement", () => {
    PLUGIN_REGISTRY.push({
      id: "broken-test-plugin",
      name: "Broken test plugin",
      description: "test only",
      kind: "module",
      category: "automate",
      defaultEnabled: false,
      dependencies: ["missing-runtime-requirement"],
    });
    try {
      expect(planPluginChange("broken-test-plugin", true, state())).toMatchObject({
        kind: "blocked",
        reason: "missing_requirements",
        blockers: [{ id: "missing-runtime-requirement" }],
      });
    } finally {
      PLUGIN_REGISTRY.pop();
    }
  });

  it("never calls the write adapter for blocked, malformed, or failed reads", async () => {
    const apply = vi.fn(async () => undefined);
    for (const pluginId of ["scheduling", "__proto__", "constructor", "toString"]) {
      await executePluginToggle({
        pluginId,
        enabled: true,
        authorize: () => undefined,
        readState: async () => state({ scheduling: false, jobs: false }),
        apply,
      });
    }
    await expect(executePluginToggle({
      pluginId: "scheduling",
      enabled: true,
      authorize: () => undefined,
      readState: async () => { throw new Error("read failed"); },
      apply,
    })).rejects.toThrow("read failed");
    expect(apply).not.toHaveBeenCalled();
  });

  it("authorizes before reading state and never reads or writes on denial", async () => {
    const calls: string[] = [];
    const apply = vi.fn(async () => { calls.push("write"); });
    await expect(executePluginToggle({
      pluginId: "scheduling",
      enabled: true,
      authorize: () => { calls.push("authorize"); throw new Error("denied"); },
      readState: async () => { calls.push("read"); return state(); },
      apply,
    })).rejects.toThrow("denied");
    expect(calls).toEqual(["authorize"]);
    expect(apply).not.toHaveBeenCalled();
  });
});

describe("plugin registry dependency graph", () => {
  it("contains only known dependency ids and no self-dependencies", () => {
    const known = new Set(PLUGIN_REGISTRY.map((plugin) => plugin.id));
    for (const plugin of PLUGIN_REGISTRY) {
      for (const dependency of plugin.dependencies ?? []) {
        expect(known, `${plugin.id} depends on unknown ${dependency}`).toContain(dependency);
        expect(dependency, `${plugin.id} depends on itself`).not.toBe(plugin.id);
      }
    }
  });

  it("contains no dependency cycle", () => {
    const byId = new Map(PLUGIN_REGISTRY.map((plugin) => [plugin.id, plugin]));
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (id: string): void => {
      if (visiting.has(id)) throw new Error(`dependency cycle at ${id}`);
      if (visited.has(id)) return;
      visiting.add(id);
      for (const dependency of byId.get(id)?.dependencies ?? []) visit(dependency);
      visiting.delete(id);
      visited.add(id);
    };
    expect(() => PLUGIN_REGISTRY.forEach((plugin) => visit(plugin.id))).not.toThrow();
  });
});
