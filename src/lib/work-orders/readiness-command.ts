import { resolveBusinessRole } from "@/lib/authz/business-action-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type WorkOrderReadinessDb = {
  from: (table: string) => unknown;
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{
    data: unknown;
    error: { message?: string } | null;
  }>;
};

export type WorkOrderReadinessIdentity =
  | { kind: "session"; businessId: string; userId: string }
  | { kind: "api_key"; businessId: string; userId: string; keyId: string };

export type WorkOrderAddressSelection =
  | { mode: "keep" }
  | { mode: "clear" }
  | { mode: "saved_site"; siteId: string }
  | { mode: "custom"; customAddress: string };

export type WorkOrderReadinessInput = {
  workOrderId: string;
  address: WorkOrderAddressSelection;
  /** null/undefined preserves assignments; [] clears; nonempty replaces. */
  workerProfileIds?: string[] | null;
};

export type WorkOrderReadinessReceipt = {
  work_order_id: string;
  business_id: string;
  site_id: string | null;
  property_address: string | null;
  status: string;
  assignment_count: number;
};

function uuid(value: unknown, label: string): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new Error(`Invalid ${label}`);
  return value;
}

function addressArgs(value: unknown): {
  p_address_mode: "saved_site" | "custom" | "clear" | "keep";
  p_site_id: string | null;
  p_custom_address: string | null;
} {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid address selection");
  const row = value as Record<string, unknown>;
  const keys = Object.keys(row).sort();
  if (row.mode === "keep" || row.mode === "clear") {
    if (keys.join(",") !== "mode") throw new Error("Invalid address selection");
    return { p_address_mode: row.mode, p_site_id: null, p_custom_address: null };
  }
  if (row.mode === "saved_site") {
    if (keys.join(",") !== "mode,siteId") throw new Error("Invalid address selection");
    return { p_address_mode: "saved_site", p_site_id: uuid(row.siteId, "site"), p_custom_address: null };
  }
  if (row.mode === "custom") {
    if (keys.join(",") !== "customAddress,mode" || typeof row.customAddress !== "string") {
      throw new Error("Invalid address selection");
    }
    const customAddress = row.customAddress.trim();
    if (!customAddress || customAddress.length > 500) throw new Error("Invalid address selection");
    return { p_address_mode: "custom", p_site_id: null, p_custom_address: customAddress };
  }
  throw new Error("Invalid address selection");
}

function workerArgs(value: unknown): string[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length > 50) throw new Error("Invalid worker selection");
  const ids = value.map((candidate) => uuid(candidate, "worker"));
  if (new Set(ids).size !== ids.length) throw new Error("Invalid worker selection");
  return ids;
}

function receipt(value: unknown): WorkOrderReadinessReceipt {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new Error("Work order readiness response is invalid");
  }
  const row = candidate as Record<string, unknown>;
  if (typeof row.work_order_id !== "string" || !UUID.test(row.work_order_id)
    || typeof row.business_id !== "string" || !UUID.test(row.business_id)
    || (row.site_id !== null && (typeof row.site_id !== "string" || !UUID.test(row.site_id)))
    || (row.property_address !== null && typeof row.property_address !== "string")
    || typeof row.status !== "string" || !Number.isInteger(row.assignment_count)) {
    throw new Error("Work order readiness response is invalid");
  }
  return {
    work_order_id: row.work_order_id,
    business_id: row.business_id,
    site_id: row.site_id as string | null,
    property_address: row.property_address as string | null,
    status: row.status,
    assignment_count: Number(row.assignment_count),
  };
}

export async function setWorkOrderReadiness(
  db: WorkOrderReadinessDb,
  identity: WorkOrderReadinessIdentity,
  input: WorkOrderReadinessInput,
): Promise<WorkOrderReadinessReceipt> {
  const businessId = uuid(identity.businessId, "business");
  const userId = uuid(identity.userId, "user");
  const workOrderId = uuid(input.workOrderId, "work order");
  const address = addressArgs(input.address);
  const workers = workerArgs(input.workerProfileIds);

  const role = await resolveBusinessRole(db, userId, businessId);
  if (role !== "owner" && role !== "admin") throw new Error("Forbidden");

  const isApiKey = identity.kind === "api_key";
  const args: Record<string, unknown> = {
    ...(isApiKey ? { p_api_key_id: uuid(identity.keyId, "API key"), p_actor_id: userId } : {}),
    p_expected_business_id: businessId,
    p_work_order_id: workOrderId,
    ...address,
    p_member_profile_ids: workers,
  };
  const { data, error } = await db.rpc(
    isApiKey ? "set_api_key_work_order_readiness_v1" : "set_work_order_readiness_v1",
    args,
  );
  if (error) throw new Error("Work order readiness update failed");
  const projected = receipt(data);
  if (projected.business_id !== businessId || projected.work_order_id !== workOrderId) {
    throw new Error("Work order readiness response is invalid");
  }
  return projected;
}

