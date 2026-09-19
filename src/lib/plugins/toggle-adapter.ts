import { planPluginChange, type PluginChangePlan } from "./change-plan";
import { resolveEnabledPlugins } from "./registry";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const table = (sb: any, name: string) => sb.from(name);

/** Read every source used by the resolved plugin map, failing closed on error. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readPluginToggleState(sb: any, businessId: string): Promise<Record<string, boolean>> {
  const results = await Promise.all([
    table(sb, "business_agent_installs").select("agent_id, enabled").eq("business_id", businessId),
    table(sb, "quoting_agent_settings").select("enabled").eq("business_id", businessId).maybeSingle(),
    table(sb, "onboarding_settings").select("enabled").eq("business_id", businessId).maybeSingle(),
    table(sb, "form_builder_settings").select("enabled").eq("business_id", businessId).maybeSingle(),
    table(sb, "automations_settings").select("enabled").eq("business_id", businessId).maybeSingle(),
    table(sb, "vault_settings").select("enabled").eq("business_id", businessId).maybeSingle(),
  ]);
  const failed = results.find((result) => result.error);
  if (failed?.error) {
    throw new Error("Unable to read current plugin state", { cause: failed.error });
  }

  const [installs, quoting, onboarding, forms, automations, vault] = results;
  return resolveEnabledPlugins(installs.data ?? [], {
    quoting_agent_settings: quoting.data ? !!quoting.data.enabled : null,
    onboarding_settings: onboarding.data ? !!onboarding.data.enabled : null,
    form_builder_settings: forms.data ? !!forms.data.enabled : null,
    automations_settings: automations.data ? !!automations.data.enabled : null,
    vault_settings: vault.data ? !!vault.data.enabled : null,
  });
}

export async function executePluginToggle(options: {
  pluginId: string;
  enabled: boolean;
  authorize: () => Promise<void> | void;
  readState: () => Promise<Record<string, boolean>>;
  apply: (pluginId: string, enabled: boolean) => Promise<void>;
}): Promise<PluginChangePlan> {
  await options.authorize();
  const current = await options.readState();
  const plan = planPluginChange(options.pluginId, options.enabled, current);
  if (plan.kind === "apply") await options.apply(plan.plugin.id, plan.enabled);
  return plan;
}
