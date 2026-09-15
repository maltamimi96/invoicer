import { describe, expect, it, vi } from "vitest";

import { createLeadAccount, ensureAccountForLead } from "./accounts";

type Row = Record<string, unknown>;

function queryResult(row: Row | null) {
  const maybeSingle = vi.fn().mockResolvedValue({ data: row, error: null });
  const eq = vi.fn(() => chain);
  const chain = { select: vi.fn(() => chain), eq, maybeSingle };
  return chain;
}

describe("ensureAccountForLead contract", () => {
  it("allows an incomplete lead with no email or phone to receive an account shell", async () => {
    const leads = queryResult({
      id: "lead-a",
      user_id: "owner-a",
      name: "Walk-in enquiry",
      email: null,
      phone: null,
      address: null,
      suburb: null,
      customer_id: null,
      source: "manual",
    });
    const single = vi.fn().mockResolvedValue({
      data: { customer_id: "account-a", created: true },
      error: null,
    });
    const rpc = vi.fn(() => ({ single }));
    const db = { from: vi.fn(() => leads), rpc };

    await expect(ensureAccountForLead(db, "biz-a", "lead-a", "owner-a"))
      .resolves.toEqual({ accountId: "account-a", created: true, resolution: "created" });
    expect(rpc).toHaveBeenCalledWith("ensure_account_for_lead", {
      p_business_id: "biz-a",
      p_lead_id: "lead-a",
      p_actor_id: "owner-a",
    });
  });

  it("fails closed when the lead is absent from the active business", async () => {
    const leads = queryResult(null);
    const rpc = vi.fn();
    const db = { from: vi.fn(() => leads), rpc };

    await expect(ensureAccountForLead(db, "biz-a", "lead-from-biz-b"))
      .rejects.toThrow("Lead not found");
    expect(rpc).not.toHaveBeenCalled();
    expect(leads.eq).toHaveBeenCalledWith("business_id", "biz-a");
  });

  it("does not report success when account resolution returns no account", async () => {
    const leads = queryResult({
      id: "lead-a",
      user_id: "owner-a",
      name: "Enquiry",
      email: "lead@example.test",
      phone: null,
      address: null,
      suburb: null,
      customer_id: null,
      source: "manual",
    });
    const rpc = vi.fn(() => ({
      single: vi.fn().mockResolvedValue({ data: null, error: null }),
    }));

    await expect(ensureAccountForLead({ from: vi.fn(() => leads), rpc }, "biz-a", "lead-a"))
      .rejects.toThrow(/could not resolve an account/i);
  });
});

describe("createLeadAccount", () => {
  it("uses the atomic idempotent lead/account command", async () => {
    const single = vi.fn().mockResolvedValue({ data: { lead_id: "lead-a", customer_id: "account-a", already_created: false }, error: null });
    const rpc = vi.fn(() => ({ single }));
    await expect(createLeadAccount({ rpc }, {
      businessId: "biz-a", actorUserId: "user-a", operationKey: "11111111-1111-4111-8111-111111111111", name: " Sam ", email: " sam@example.test ",
    })).resolves.toEqual({ leadId: "lead-a", accountId: "account-a", kind: "created" });
    expect(rpc).toHaveBeenCalledWith("create_lead_account", expect.objectContaining({
      p_business_id: "biz-a", p_operation_key: "11111111-1111-4111-8111-111111111111", p_name: "Sam", p_email: "sam@example.test",
    }));
  });
});
