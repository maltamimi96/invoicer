import { describe, expect, it } from "vitest";
import { STAGES, STAGE_BY_STATUS, NEXT_STATUS, canManuallySetLeadStage } from "../components/leads/lead-shared";

describe("lead stage visibility", () => {
  it("renders every lifecycle stage exactly once", () => {
    expect(STAGES.map(s => s.status)).toEqual([
      "new", "contacted", "engaged", "qualified", "quoted", "proposal_sent",
      "awaiting_payment", "won", "lost", "disqualified",
    ]);
    for (const stage of STAGES) expect(STAGE_BY_STATUS[stage.status]).toEqual(stage);
  });
  it("does not offer manual win or automatic quoted-to-won shortcut", () => {
    expect(canManuallySetLeadStage("won")).toBe(false);
    expect(Object.values(NEXT_STATUS)).not.toContain("won");
    expect(canManuallySetLeadStage("qualified")).toBe(true);
    for (const stage of STAGES) expect(canManuallySetLeadStage(stage.status, "won")).toBe(false);
  });
});
