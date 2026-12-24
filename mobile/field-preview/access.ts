import type { SupabaseClient } from "@supabase/supabase-js";
const roles = ["admin", "editor", "viewer", "worker"] as const;
export type Business = {
  id: string;
  name: string;
  logo_url?: string;
  role: "owner" | (typeof roles)[number];
};
export type AccountData = {
  business: Business;
  jobs: {
    id: string;
    number: string;
    title: string;
    property_address: string | null;
    cover?: string;
    status: string;
    scheduled_date: string | null;
    created_at?: string;
    latest?: { content: string; created_at: string } | null;
  }[];
  asOf: string;
};

// Only public assets from the configured Kirei storage origin. Never contact a URL supplied by another tenant.
export function publicArtwork(
  client: SupabaseClient,
  value: unknown,
  bucket: "logos" | "work-order-photos",
) {
  if (typeof value !== "string" || !value || value.length > 2048)
    return undefined;
  try {
    const asset = new URL(value);
    const folder = new URL(
      client.storage.from(bucket).getPublicUrl("asset").data.publicUrl,
    );
    if (
      asset.protocol === "https:" &&
      asset.origin === folder.origin &&
      asset.pathname.startsWith("/storage/v1/object/public/" + bucket + "/") &&
      !asset.username &&
      !asset.password
    )
      return asset.href;
  } catch {}
  return undefined;
}
function logo(row: { logo_url?: string | null }, client: SupabaseClient) {
  const logo_url = publicArtwork(client, row.logo_url, "logos");
  return logo_url ? { logo_url } : {};
}
async function assertUser(client: SupabaseClient, userId: string) {
  const { data, error } = await client.auth.getUser();
  if (error) throw error;
  if (!userId || data.user?.id !== userId) throw Error("Sign in again");
  if (data.user.factors?.some((f) => f.status === "verified")) {
    const level = await client.auth.mfa.getAuthenticatorAssuranceLevel();
    if (level.error) throw level.error;
    if (level.data.currentLevel !== "aal2")
      throw Error("Second factor required");
  }
}

// A chat only needs its selected business. Check identity (including MFA),
// ownership and membership together instead of enumerating every workspace.
// Never take the selected role on trust or reuse a previous check.
export async function chatBusiness(
  client: SupabaseClient,
  uid: string,
  selected: Business,
) {
  const [, { data: company }, { data: links }] = await Promise.all([
    assertUser(client, uid),
    client
      .from("businesses")
      .select("id,user_id,currency")
      .eq("id", selected.id)
      .maybeSingle()
      .throwOnError(),
    client
      .from("business_members")
      .select("role")
      .eq("business_id", selected.id)
      .eq("user_id", uid)
      .eq("status", "active")
      .throwOnError(),
  ]);
  if (
    !company ||
    company.id !== selected.id ||
    links.length > 1 ||
    links.some((link) => !roles.includes(link.role))
  )
    throw Error("ACCESS");
  const role = company.user_id === uid ? "owner" : links[0]?.role;
  if (!role || role !== selected.role) throw Error("ACCESS");
  return company;
}

// Never accept a role or a business supplied by the login form.
export async function accountBusinesses(
  client: SupabaseClient,
  userId: string,
): Promise<Business[]> {
  const [, owned, links] = await Promise.all([
    assertUser(client, userId),
    client
      .from("businesses")
      .select("id,name,logo_url")
      .eq("user_id", userId)
      .throwOnError(),
    client
      .from("business_members")
      .select("business_id,role")
      .eq("user_id", userId)
      .eq("status", "active")
      .throwOnError(),
  ]);
  const list: Business[] = owned.data.map((b) => ({
    id: b.id,
    name: b.name,
    ...logo(b, client),
    role: "owner",
  }));
  const members = new Map<string, Business["role"]>();
  for (const link of links.data) {
    if (!roles.includes(link.role) || members.has(link.business_id))
      throw Error("Membership unclear");
    members.set(link.business_id, link.role);
  }
  if (members.size) {
    const { data } = await client
      .from("businesses")
      .select("id,name,logo_url")
      .in("id", [...members.keys()])
      .throwOnError();
    for (const row of data) {
      const role = members.get(row.id);
      if (role && !list.some((b) => b.id === row.id))
        list.push({ id: row.id, name: row.name, role, ...logo(row, client) });
    }
  }
  return list;
}

export async function accountJobs(
  client: SupabaseClient,
  userId: string,
  businessId: string,
  selected?: Business,
): Promise<AccountData> {
  // A selected workspace avoids enumerating every membership again, but its
  // identity, MFA and exact current role are always independently revalidated.
  if (selected && selected.id !== businessId) throw Error("ACCESS");
  if (selected) await chatBusiness(client, userId, selected);
  const business =
    selected ||
    (await accountBusinesses(client, userId)).find((b) => b.id === businessId);
  if (!business) throw Error("Access unavailable");
  // Database RLS restricts both direct and multi-worker assignments. Verify again
  // against the caller's profiles before rendering any worker data.
  const { data } = await client
    .from("work_orders")
    .select(
      "id,number,title,property_address,status,scheduled_date,assigned_to_profile_id,created_at,cover:photos->0->>url,work_order_updates(content,created_at)",
    )
    .eq("business_id", business.id)
    .eq("work_order_updates.business_id", business.id)
    .order("created_at", {
      referencedTable: "work_order_updates",
      ascending: false,
    })
    .order("id", { referencedTable: "work_order_updates" })
    .limit(1, { referencedTable: "work_order_updates" })
    .order("created_at", { ascending: false })
    .limit(200)
    .throwOnError();
  let rows = data;
  if (business.role === "worker" && data.length) {
    const { data: profiles } = await client
      .from("member_profiles")
      .select("id")
      .eq("business_id", business.id)
      .eq("user_id", userId)
      .throwOnError();
    const ids = profiles.map((p) => p.id);
    if (!ids.length) rows = [];
    else {
      const { data: assignments } = await client
        .from("work_order_assignments")
        .select("work_order_id")
        .eq("business_id", business.id)
        .in("member_profile_id", ids)
        .in(
          "work_order_id",
          data.map((j) => j.id),
        )
        .throwOnError();
      const assigned = new Set(assignments.map((a) => a.work_order_id));
      rows = data.filter(
        (j) => ids.includes(j.assigned_to_profile_id) || assigned.has(j.id),
      );
    }
  }
  return {
    business,
    asOf: new Date().toISOString(),
    jobs: rows.map(
      ({
        id,
        number,
        title,
        property_address,
        status,
        scheduled_date,
        created_at,
        work_order_updates,
        cover,
      }) => {
        const image = publicArtwork(client, cover, "work-order-photos");
        return {
          created_at,
          ...(image ? { cover: image } : {}),
          latest: work_order_updates[0] ?? null,
          title,
          property_address,
          id,
          number,
          status,
          scheduled_date,
        };
      },
    ),
  };
}
