import { supabase } from "./supabase";

export type MobileLifecycleAccount = {
  id: string;
  name: string;
  company: string | null;
  email: string | null;
  phone?: string | null;
  lifecycle_stage: "lead" | "client";
  [key: string]: unknown;
};

/** Mobile customer boundary; the RPC applies rollout/read-cutover semantics. */
export async function listMobileAccounts(
  businessId: string,
  scope: "customer" | "operational" = "customer",
  includeArchived = false,
): Promise<MobileLifecycleAccount[]> {
  const { data, error } = await supabase.rpc("list_lifecycle_accounts", {
    p_business_id: businessId,
    p_scope: scope,
    p_include_archived: includeArchived,
  });
  if (error) throw error;
  return (data ?? []) as MobileLifecycleAccount[];
}

export const listMobileCustomers = (businessId: string) => listMobileAccounts(businessId, "customer");
