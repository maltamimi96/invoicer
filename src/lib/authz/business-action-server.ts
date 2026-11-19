import type { Role } from "@/lib/permissions";
import {
  assertRoleAllowsBusinessAction,
  type BusinessAction,
} from "@/lib/authz/business-actions";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export async function resolveBusinessRole(db: Db, userId: string, businessId: string): Promise<Role> {
  const [{ data: business, error: businessError }, { data: member, error: memberError }] = await Promise.all([
    db.from("businesses").select("user_id").eq("id", businessId).maybeSingle(),
    db.from("business_members").select("role").eq("business_id", businessId)
      .eq("user_id", userId).eq("status", "active").maybeSingle(),
  ]);
  if (businessError || !business) throw new Error("Forbidden");
  if (business.user_id === userId) return "owner";
  if (memberError || !member?.role) throw new Error("Forbidden");
  return member.role as Role;
}

export async function assertBusinessAction(
  db: Db,
  userId: string,
  businessId: string,
  action: BusinessAction,
): Promise<Role> {
  const role = await resolveBusinessRole(db, userId, businessId);
  assertRoleAllowsBusinessAction(role, action);
  return role;
}
