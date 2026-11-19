import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { listVaultItems, getVaultLog, vaultReady } from "@/lib/actions/vault";
import { listCustomers } from "@/lib/actions/customers";
import { VaultClient } from "@/components/vault/vault-client";

export default async function VaultPage() {
  const user = await getUser().catch(() => null);
  if (!user) redirect("/auth/login");
  const [items, log, ready, customers] = await Promise.all([
    listVaultItems(),
    getVaultLog(),
    vaultReady(),
    listCustomers(),
  ]);

  return (
    <VaultClient
      items={items}
      customers={customers.map(({ id, name }) => ({ id, name }))}
      log={log}
      ready={ready}
    />
  );
}
