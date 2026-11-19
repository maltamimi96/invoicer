import type { Customer } from "@/types/database";
import type { LifecycleDb } from "./accounts";

export type LifecycleAccountScope = "customer" | "operational";

/** Single lifecycle-aware account read boundary for web, API, and MCP surfaces. */
export async function listLifecycleAccounts(
  db: LifecycleDb,
  businessId: string,
  scope: LifecycleAccountScope,
  includeArchived = false,
): Promise<Customer[]> {
  const { data, error } = await db.rpc("list_lifecycle_accounts", {
    p_business_id: businessId,
    p_scope: scope,
    p_include_archived: includeArchived,
  });
  if (error) throw new Error(error.message ?? "Could not list lifecycle accounts");
  return (data ?? []) as Customer[];
}

export function filterLifecycleAccounts(
  accounts: Customer[],
  search?: string | null,
  limit = 50,
): Customer[] {
  const needle = search?.trim().toLocaleLowerCase();
  const filtered = needle ? accounts.filter((account) =>
    [account.name, account.email, account.company]
      .some((value) => value?.toLocaleLowerCase().includes(needle))) : accounts;
  return filtered.slice(0, Math.max(1, Math.min(200, Math.trunc(limit))));
}

export async function getLifecycleAccount(
  db: LifecycleDb,
  businessId: string,
  accountId: string,
  scope: LifecycleAccountScope,
): Promise<Customer | null> {
  const accounts = await listLifecycleAccounts(db, businessId, scope, true);
  return accounts.find((account) => account.id === accountId) ?? null;
}
