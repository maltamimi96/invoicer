import { describe, expect, it, vi } from "vitest";

import { promoteProspectToLead } from "./prospects";

function rpcResult(data: unknown, error: unknown = null) {
  const single = vi.fn().mockResolvedValue({ data, error });
  const rpc = vi.fn(() => ({ single }));
  return { db: { rpc }, rpc, single };
}

const input = {
  businessId: "biz-a",
  prospectId: "prospect-1",
  promotionKey: " event-1 ",
  actorUserId: "owner-1",
};

describe("promoteProspectToLead contract", () => {
  it("requires a stable non-empty opportunity key before touching the database", async () => {
    const { db, rpc } = rpcResult(null);

    await expect(promoteProspectToLead(db, { ...input, promotionKey: "  " }))
      .rejects.toThrow(/stable promotion key/i);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("passes active-business, prospect and normalized operation identity to the atomic RPC", async () => {
    const { db, rpc } = rpcResult({
      customer_id: "account-1",
      lead_id: "lead-1",
      created_lead: true,
      review_required: false,
    });

    await expect(promoteProspectToLead(db, input)).resolves.toEqual({
      kind: "created",
      accountId: "account-1",
      leadId: "lead-1",
    });
    expect(rpc).toHaveBeenCalledWith("promote_prospect_to_lead", {
      p_business_id: "biz-a",
      p_prospect_id: "prospect-1",
      p_actor_id: "owner-1",
      p_operation_key: "event-1",
      p_explicit_lead_id: null,
    });
  });

  it("reports an idempotent retry as reuse of the RPC-selected lead", async () => {
    const { db } = rpcResult({
      customer_id: "account-1",
      lead_id: "lead-1",
      created_lead: false,
      review_required: false,
    });

    await expect(promoteProspectToLead(db, input)).resolves.toEqual({
      kind: "reused",
      accountId: "account-1",
      leadId: "lead-1",
    });
  });

  it("returns review_required instead of guessing through an identity conflict", async () => {
    const { db } = rpcResult({
      review_required: true,
      review_reason: "email_and_phone_resolve_to_different_accounts",
    });

    await expect(promoteProspectToLead(db, input)).resolves.toEqual({
      kind: "review_required",
      reason: "email_and_phone_resolve_to_different_accounts",
    });
  });

  it.each(["PGRST116", "42501"])(
    "fails closed for missing or cross-business prospects (%s)",
    async (code) => {
      const { db } = rpcResult(null, { code, message: "database detail" });

      await expect(promoteProspectToLead(db, input))
        .rejects.toThrow("Prospect not found or access denied");
    },
  );

  it("refuses an incomplete provenance response", async () => {
    const { db } = rpcResult({
      customer_id: "account-1",
      lead_id: null,
      created_lead: true,
      review_required: false,
    });

    await expect(promoteProspectToLead(db, input))
      .rejects.toThrow(/incomplete provenance/i);
  });
});
