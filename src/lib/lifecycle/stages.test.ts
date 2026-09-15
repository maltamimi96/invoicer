import { describe, expect, it, vi } from "vitest";

import { assertCallerMaySetLeadStage, setLeadStage } from "./stages";

describe("lead lifecycle stage command", () => {
  it("rejects every direct attempt to set Won", () => {
    expect(() => assertCallerMaySetLeadStage("won")).toThrow(/only after an attributed successful payment/i);
  });

  it.each([
    "new",
    "engaged",
    "qualified",
    "proposal_sent",
    "awaiting_payment",
    "lost",
    "disqualified",
  ] as const)("permits the non-payment stage %s", (stage) => {
    expect(() => assertCallerMaySetLeadStage(stage)).not.toThrow();
  });

  it("sends a business-scoped non-Won transition to the shared command", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });

    await expect(setLeadStage({ rpc }, "biz-a", "lead-a", "awaiting_payment"))
      .resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledWith("set_lead_stage", {
      p_business_id: "biz-a",
      p_lead_id: "lead-a",
      p_stage: "awaiting_payment",
    });
  });

  it("fails closed when the database denies or cannot find the lead", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: false, error: null });

    await expect(setLeadStage({ rpc }, "biz-a", "lead-from-biz-b", "qualified"))
      .rejects.toThrow(/not found or stage transition denied/i);
  });

  it("does not mask a command failure", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "forbidden" } });

    await expect(setLeadStage({ rpc }, "biz-a", "lead-a", "lost"))
      .rejects.toThrow("forbidden");
  });
});
