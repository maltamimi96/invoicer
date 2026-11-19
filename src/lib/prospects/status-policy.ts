import type { ProspectStatus } from "@/types/database";

export type ProspectConversionSnapshot = {
  status: ProspectStatus;
  lead_id: string | null;
};

export function isConvertedProspect(prospect: ProspectConversionSnapshot): boolean {
  return prospect.status === "converted" || Boolean(prospect.lead_id);
}

export function assertProspectStatusPatchAllowed(
  current: ProspectConversionSnapshot,
  requestedStatus: ProspectStatus | undefined,
): void {
  if (requestedStatus === undefined) return;
  if (isConvertedProspect(current)) {
    if (requestedStatus !== "converted") {
      throw new Error("A converted prospect cannot return to an earlier status.");
    }
    return;
  }
  if (requestedStatus === "converted") {
    throw new Error("Use Convert to lead so the prospect keeps its Lead link and history.");
  }
}
