import type { Role } from "@/lib/permissions";

export type BusinessAction =
  | "read"
  | "sales_write"
  | "sensitive_money"
  | "identity_conflict"
  | "access_manage"
  | "assigned_job_capture";

const ALLOWED: Record<BusinessAction, readonly Role[]> = {
  read: ["owner", "admin", "editor", "viewer"],
  sales_write: ["owner", "admin", "editor"],
  sensitive_money: ["owner", "admin"],
  identity_conflict: ["owner", "admin"],
  access_manage: ["owner", "admin"],
  assigned_job_capture: ["owner", "admin", "editor", "worker"],
};

export function roleAllowsBusinessAction(role: Role, action: BusinessAction): boolean {
  return ALLOWED[action].includes(role);
}

export function assertRoleAllowsBusinessAction(role: Role, action: BusinessAction): void {
  if (!roleAllowsBusinessAction(role, action)) throw new Error("Forbidden");
}
