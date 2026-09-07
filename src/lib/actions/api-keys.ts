"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getActiveBizId } from "@/lib/active-business";
import { canManageSettings, type Role } from "@/lib/permissions";
import { generateApiKey } from "@/lib/api-auth";
import type { ApiScope, BusinessApiKey, ALL_API_SCOPES } from "@/types/database";
import { ALL_API_SCOPES as VALID_SCOPES } from "@/types/database";

import { getUser } from "@/lib/auth";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tbl = (sb: any, name: string) => sb.from(name);

async function getCallerContext() {
  const supabase = await createClient();
  const user = await getUser();

  const businessId = await getActiveBizId(supabase, user.id);

  // Check role
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: biz } = await (supabase as any).from("businesses").select("user_id").eq("id", businessId).single();
  let role: Role = "owner";
  if (biz?.user_id !== user.id) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: member } = await (supabase as any)
      .from("business_members")
      .select("role")
      .eq("business_id", businessId)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();
    role = (member?.role ?? "viewer") as Role;
  }

  if (!canManageSettings(role)) throw new Error("Forbidden");

  return { user, businessId };
}

/**
 * Create a new API key. Returns the plaintext key — shown once, never stored.
 */
export async function createApiKey(
  label: string,
  scopes: ApiScope[]
): Promise<{ key: string; apiKey: Omit<BusinessApiKey, "key_hash"> }> {
  const { user, businessId } = await getCallerContext();

  if (!label || label.trim().length === 0) throw new Error("Label is required");
  if (label.length > 100) throw new Error("Label must be 100 characters or less");
  if (!scopes.length) throw new Error("At least one scope is required");

  // Validate scopes
  const validValues = VALID_SCOPES.map((s) => s.value);
  for (const scope of scopes) {
    if (!validValues.includes(scope)) throw new Error(`Invalid scope: ${scope}`);
  }

  const { key, prefix, hashPromise } = generateApiKey();
  const keyHash = await hashPromise;

  const sb = createAdminClient();
  const { data, error } = await tbl(sb, "business_api_keys")
    .insert({
      business_id: businessId,
      user_id: user.id,
      label: label.trim(),
      key_prefix: prefix,
      key_hash: keyHash,
      scopes,
    })
    .select("id, business_id, user_id, label, key_prefix, scopes, created_at, last_used_at, expires_at, revoked_at")
    .single();

  if (error) throw new Error("Failed to create API key");

  revalidatePath("/settings");

  return { key, apiKey: data };
}

/**
 * List all active (non-revoked) API keys for the current business.
 */
export async function listApiKeys(): Promise<Omit<BusinessApiKey, "key_hash">[]> {
  const { businessId } = await getCallerContext();

  const sb = createAdminClient();
  const { data, error } = await tbl(sb, "business_api_keys")
    .select("id, business_id, user_id, label, key_prefix, scopes, created_at, last_used_at, expires_at, revoked_at")
    .eq("business_id", businessId)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });

  if (error) throw new Error("Failed to list API keys");
  return data ?? [];
}

/**
 * Every business this user may MANAGE SETTINGS for, with its name.
 *
 * Role is resolved per business on purpose: owning one business says nothing
 * about your rights in another, and API keys are admin credentials. A viewer
 * in business B must never see B's keys just because they own business A.
 */
async function manageableBusinesses(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string,
): Promise<Array<{ id: string; name: string }>> {
  const [{ data: owned }, { data: memberships }] = await Promise.all([
    supabase.from("businesses").select("id, name").eq("user_id", userId),
    supabase.from("business_members")
      .select("role, businesses(id, name)")
      .eq("user_id", userId).eq("status", "active"),
  ]);

  const out = new Map<string, string>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (owned ?? []).forEach((b: any) => out.set(b.id, b.name));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (memberships ?? []).forEach((m: any) => {
    if (m.businesses && canManageSettings((m.role ?? "viewer") as Role)) {
      out.set(m.businesses.id, m.businesses.name);
    }
  });
  return [...out.entries()].map(([id, name]) => ({ id, name }));
}

/**
 * Active connections belonging to the user's OTHER businesses.
 *
 * Why this exists: the MCP consent screen mints an `inv_*` admin key against
 * whichever business was chosen there, while this page only ever listed the
 * ACTIVE one. Connect to a business you do not currently have open — which the
 * consent screen used to make easy, since it defaulted to the first business
 * rather than the open one — and the credential became invisible here. An
 * admin token you cannot see is one you cannot revoke, which is the part that
 * matters.
 */
export async function listApiKeysElsewhere(): Promise<
  Array<{ businessId: string; businessName: string; keys: Omit<BusinessApiKey, "key_hash">[] }>
> {
  const supabase = await createClient();
  const user = await getUser();
  const activeId = await getActiveBizId(supabase, user.id);

  const businesses = (await manageableBusinesses(supabase, user.id))
    .filter((b) => b.id !== activeId);
  if (businesses.length === 0) return [];

  const sb = createAdminClient();
  const { data, error } = await tbl(sb, "business_api_keys")
    .select("id, business_id, user_id, label, key_prefix, scopes, created_at, last_used_at, expires_at, revoked_at")
    .in("business_id", businesses.map((b) => b.id))
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error("Failed to list API keys");

  return businesses
    .map((b) => ({
      businessId: b.id,
      businessName: b.name,
      keys: (data ?? []).filter((k: { business_id: string }) => k.business_id === b.id),
    }))
    .filter((g) => g.keys.length > 0);
}

/**
 * Revoke an API key (soft-delete by setting revoked_at).
 */
export async function revokeApiKey(id: string): Promise<void> {
  const supabase = await createClient();
  const user = await getUser();
  const sb = createAdminClient();

  // Authorise against the key's OWN business, not the active one.
  //
  // This used to filter the UPDATE by the active business id, which meant
  // revoking a key belonging to another business matched zero rows, returned
  // no error, and reported success while the credential stayed live. Since the
  // page now shows those keys, revoke has to actually work on them — and it
  // must still refuse a business the caller cannot manage.
  const { data: key } = await tbl(sb, "business_api_keys")
    .select("id, business_id").eq("id", id).maybeSingle();
  if (!key) throw new Error("API key not found");

  const allowed = await manageableBusinesses(supabase, user.id);
  if (!allowed.some((b) => b.id === key.business_id)) throw new Error("Forbidden");

  const { error } = await tbl(sb, "business_api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("business_id", key.business_id);

  if (error) throw new Error("Failed to revoke API key");
  revalidatePath("/settings");
}
