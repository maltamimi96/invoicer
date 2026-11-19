import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { resolveBusinessRole } = vi.hoisted(() => ({ resolveBusinessRole: vi.fn() }));
vi.mock("@/lib/authz/business-action-server", () => ({ resolveBusinessRole }));

import { setWorkOrderReadiness } from "./readiness-command";

const businessId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const workOrderId = "33333333-3333-4333-8333-333333333333";
const siteId = "44444444-4444-4444-8444-444444444444";
const workerId = "55555555-5555-4555-8555-555555555555";
const keyId = "66666666-6666-4666-8666-666666666666";

function db(row: Record<string, unknown> = {}) {
  const rpc = vi.fn().mockResolvedValue({
    data: [{
      work_order_id: workOrderId,
      business_id: businessId,
      site_id: null,
      property_address: null,
      status: "draft",
      assignment_count: 0,
      private_note: "must not escape",
      ...row,
    }],
    error: null,
  });
  return { from: vi.fn(), rpc };
}

describe("prepared work-order readiness adapter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveBusinessRole.mockResolvedValue("owner");
  });

  it.each([
    [{ mode: "keep" }, { p_address_mode: "keep", p_site_id: null, p_custom_address: null }],
    [{ mode: "clear" }, { p_address_mode: "clear", p_site_id: null, p_custom_address: null }],
    [{ mode: "saved_site", siteId }, { p_address_mode: "saved_site", p_site_id: siteId, p_custom_address: null }],
    [{ mode: "custom", customAddress: "  10 Test Street  " }, { p_address_mode: "custom", p_site_id: null, p_custom_address: "10 Test Street" }],
  ] as const)("serializes the explicit %s address mode", async (address, expected) => {
    const database = db();
    await setWorkOrderReadiness(database, { kind: "session", businessId, userId }, {
      workOrderId,
      address,
    });
    expect(database.rpc).toHaveBeenCalledWith("set_work_order_readiness_v1", expect.objectContaining({
      p_expected_business_id: businessId,
      p_work_order_id: workOrderId,
      p_member_profile_ids: null,
      ...expected,
    }));
  });

  it.each([
    [undefined, null],
    [null, null],
    [[], []],
    [[workerId], [workerId]],
  ])("preserves the null/empty/nonempty worker distinction for %j", async (workerProfileIds, expected) => {
    const database = db();
    await setWorkOrderReadiness(database, { kind: "session", businessId, userId }, {
      workOrderId,
      address: { mode: "keep" },
      workerProfileIds,
    });
    expect(database.rpc).toHaveBeenCalledWith("set_work_order_readiness_v1", expect.objectContaining({
      p_member_profile_ids: expected,
    }));
  });

  it("binds API-key identity and scope revalidation arguments to the dedicated RPC", async () => {
    resolveBusinessRole.mockResolvedValue("admin");
    const database = db({ status: "assigned", assignment_count: 1 });
    await setWorkOrderReadiness(database, { kind: "api_key", businessId, userId, keyId }, {
      workOrderId,
      address: { mode: "keep" },
      workerProfileIds: [workerId],
    });
    expect(resolveBusinessRole).toHaveBeenCalledWith(database, userId, businessId);
    expect(database.rpc).toHaveBeenCalledWith("set_api_key_work_order_readiness_v1", expect.objectContaining({
      p_api_key_id: keyId,
      p_actor_id: userId,
      p_expected_business_id: businessId,
    }));
  });

  it.each(["editor", "viewer", "worker"])("denies the %s role before RPC", async (role) => {
    resolveBusinessRole.mockResolvedValue(role);
    const database = db();
    await expect(setWorkOrderReadiness(database, { kind: "session", businessId, userId }, {
      workOrderId,
      address: { mode: "keep" },
    })).rejects.toThrow("Forbidden");
    expect(database.rpc).not.toHaveBeenCalled();
  });

  it.each([
    { mode: "unknown" },
    { mode: "keep", siteId },
    { mode: "clear", customAddress: "unexpected" },
    { mode: "saved_site", siteId, customAddress: "unexpected" },
    { mode: "custom", customAddress: "   " },
  ])("rejects conflicting or unknown address payload %j before RPC", async (address) => {
    const database = db();
    await expect(setWorkOrderReadiness(database, { kind: "session", businessId, userId }, {
      workOrderId,
      address: address as never,
    })).rejects.toThrow("Invalid address selection");
    expect(database.rpc).not.toHaveBeenCalled();
  });

  it("rejects duplicate and malformed workers before RPC", async () => {
    for (const workerProfileIds of [[workerId, workerId], ["not-a-uuid"]]) {
      const database = db();
      await expect(setWorkOrderReadiness(database, { kind: "session", businessId, userId }, {
        workOrderId,
        address: { mode: "keep" },
        workerProfileIds,
      })).rejects.toThrow("Invalid worker");
      expect(database.rpc).not.toHaveBeenCalled();
    }
  });

  it("returns only the allowlisted receipt", async () => {
    const result = await setWorkOrderReadiness(db(), { kind: "session", businessId, userId }, {
      workOrderId,
      address: { mode: "keep" },
    });
    expect(result).toEqual({
      work_order_id: workOrderId,
      business_id: businessId,
      site_id: null,
      property_address: null,
      status: "draft",
      assignment_count: 0,
    });
    expect(result).not.toHaveProperty("private_note");
  });

  it("uses a generic failure and rejects mismatched receipts", async () => {
    const failed = db();
    failed.rpc.mockResolvedValue({ data: null, error: { message: "private database detail" } });
    await expect(setWorkOrderReadiness(failed, { kind: "session", businessId, userId }, {
      workOrderId,
      address: { mode: "keep" },
    })).rejects.toThrow("Work order readiness update failed");

    const mismatched = db({ business_id: "77777777-7777-4777-8777-777777777777" });
    await expect(setWorkOrderReadiness(mismatched, { kind: "session", businessId, userId }, {
      workOrderId,
      address: { mode: "keep" },
    })).rejects.toThrow("response is invalid");
  });
});

describe("prepared work-order readiness SQL contract", () => {
  const migration = readFileSync("supabase/migrations/20261119090000_work_order_readiness_command.sql", "utf8");

  it("keeps the command unreferenced by existing writers", () => {
    for (const path of [
      "src/lib/actions/work-orders.ts",
      "src/lib/actions/schedule.ts",
      "src/lib/mcp/register-tools.ts",
    ]) {
      expect(readFileSync(path, "utf8")).not.toContain("set_work_order_readiness_v1");
    }
  });

  it("binds session and API-key actors and revokes unintended execution", () => {
    expect(migration).toContain("auth.role() IS DISTINCT FROM 'authenticated'");
    expect(migration).toContain("auth.uid()");
    expect(migration).toContain("auth.role() IS DISTINCT FROM 'service_role'");
    expect(migration).toContain("k.user_id = p_actor_id");
    expect(migration).toContain("'work_orders:write' = ANY(v_key.scopes)");
    expect(migration).toContain("v_role NOT IN ('owner', 'admin')");
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.apply_work_order_readiness_v1[\s\S]*FROM PUBLIC, anon, authenticated, service_role/);
  });

  it("validates all address modes and workers before replacing assignments", () => {
    for (const mode of ["saved_site", "custom", "clear", "keep"]) expect(migration).toContain(`'${mode}'`);
    expect(migration).toContain("p_address_mode IS NULL OR p_address_mode NOT IN");
    expect(migration).toContain("p_site_id IS NOT NULL OR p_custom_address IS NOT NULL");
    expect(migration).toContain("c.id = v_work_order.customer_id");
    expect(migration).toContain("c.business_id = p_expected_business_id");
    expect(migration).toContain("s.account_id = v_work_order.customer_id");
    expect(migration).toContain("s.archived = false");
    expect(migration).toContain("mp.is_active = true");
    expect(migration).toContain("pg_catalog.count(DISTINCT candidate)");
    expect(migration.indexOf("Invalid worker selection")).toBeLessThan(migration.indexOf("DELETE FROM public.work_order_assignments"));
  });

  it("distinguishes null, empty and nonempty workers with narrow status transitions", () => {
    expect(migration).toContain("IF p_member_profile_ids IS NOT NULL THEN");
    expect(migration).toContain("cardinality(p_member_profile_ids) > 0 AND v_work_order.status = 'draft'");
    expect(migration).toContain("cardinality(p_member_profile_ids) = 0 AND v_work_order.status = 'assigned'");
    expect(migration).toContain("ELSE v_work_order.status");
    expect(migration).toContain("WHEN p_member_profile_ids IS NULL THEN wo.assigned_to_profile_id");
    expect(migration).toContain("WHEN pg_catalog.cardinality(p_member_profile_ids) = 0 THEN NULL");
    expect(migration).toContain("ELSE v_primary_profile_id");
  });
});

