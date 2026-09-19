import { PLUGIN_REGISTRY, type PluginDefinition } from "./registry";

export type PluginBlockReason =
  | "unknown_plugin"
  | "immutable_core"
  | "missing_requirements"
  | "enabled_dependents";

export type PluginReference = Pick<PluginDefinition, "id" | "name">;

export type PluginChangePlan =
  | { kind: "apply"; plugin: PluginReference; enabled: boolean }
  | { kind: "noop"; plugin: PluginReference; enabled: boolean }
  | {
      kind: "blocked";
      reason: PluginBlockReason;
      plugin: PluginReference | { id: string; name: string };
      blockers: PluginReference[];
      enabled: boolean;
    };

const ref = (plugin: PluginDefinition): PluginReference => ({ id: plugin.id, name: plugin.name });

/** Plan one toggle without reading storage, mutating input, or causing side effects. */
export function planPluginChange(
  pluginId: string,
  enabled: boolean,
  current: Readonly<Record<string, boolean>>,
): PluginChangePlan {
  // Do not index PLUGINS_BY_ID with caller input: inherited object names such as
  // `constructor` and `__proto__` must remain unknown rather than resolving.
  const plugin = PLUGIN_REGISTRY.find((candidate) => candidate.id === pluginId);
  if (!plugin) {
    return {
      kind: "blocked",
      reason: "unknown_plugin",
      plugin: { id: pluginId, name: pluginId },
      blockers: [],
      enabled,
    };
  }

  if (plugin.core) {
    return enabled
      ? { kind: "noop", plugin: ref(plugin), enabled: true }
      : {
          kind: "blocked",
          reason: "immutable_core",
          plugin: ref(plugin),
          blockers: [ref(plugin)],
          enabled: false,
        };
  }

  const currentlyEnabled = Object.hasOwn(current, plugin.id)
    ? current[plugin.id]
    : plugin.defaultEnabled;
  if (currentlyEnabled === enabled) {
    return { kind: "noop", plugin: ref(plugin), enabled };
  }

  if (enabled) {
    const declaredRequirements = plugin.dependencies ?? [];
    const requiredIds = new Set(declaredRequirements);
    const blockers = PLUGIN_REGISTRY
      .filter((candidate) => requiredIds.has(candidate.id))
      .filter((candidate) => !(Object.hasOwn(current, candidate.id)
        ? current[candidate.id]
        : candidate.defaultEnabled))
      .map(ref);
    const knownIds = new Set(PLUGIN_REGISTRY.map((candidate) => candidate.id));
    for (const dependencyId of declaredRequirements) {
      if (!knownIds.has(dependencyId)) blockers.push({ id: dependencyId, name: dependencyId });
    }
    if (blockers.length > 0) {
      return {
        kind: "blocked",
        reason: "missing_requirements",
        plugin: ref(plugin),
        blockers,
        enabled,
      };
    }
  } else {
    const blockers = PLUGIN_REGISTRY
      .filter((candidate) => candidate.dependencies?.includes(plugin.id))
      .filter((candidate) => Object.hasOwn(current, candidate.id)
        ? current[candidate.id]
        : candidate.defaultEnabled)
      .map(ref);
    if (blockers.length > 0) {
      return {
        kind: "blocked",
        reason: "enabled_dependents",
        plugin: ref(plugin),
        blockers,
        enabled,
      };
    }
  }

  return { kind: "apply", plugin: ref(plugin), enabled };
}

export function pluginChangeBlockMessage(plan: Extract<PluginChangePlan, { kind: "blocked" }>): string {
  if (plan.reason === "unknown_plugin") return `Unknown plugin "${plan.plugin.id}"`;
  if (plan.reason === "immutable_core") return `${plan.plugin.name} is a core module and can't be disabled`;
  if (plan.reason === "missing_requirements") {
    return `Enable ${plan.blockers.map((plugin) => plugin.name).join(", ")} first — ${plan.plugin.name} depends on ${plan.blockers.length > 1 ? "them" : "it"}.`;
  }
  return `Disable ${plan.blockers.map((plugin) => plugin.name).join(", ")} first — ${plan.blockers.length > 1 ? "they depend" : "it depends"} on ${plan.plugin.name}.`;
}
