type Db = any;

export const CONVERTED_PROSPECT_DELETE_MESSAGE =
  "This prospect has been converted and cannot be deleted. Keep it to preserve the conversion history.";

type ProspectDeletionRow = { id: string; status: string; lead_id: string | null };
const PROSPECT_STATUSES = new Set(["new", "contacted", "responded", "qualified", "unqualified", "converted"]);

function validDeletionRow(row: unknown): row is ProspectDeletionRow {
  if (!row || typeof row !== "object") return false;
  const candidate = row as Partial<ProspectDeletionRow>;
  return typeof candidate.id === "string"
    && candidate.id.length > 0
    && typeof candidate.status === "string"
    && PROSPECT_STATUSES.has(candidate.status)
    && (candidate.lead_id === null || (typeof candidate.lead_id === "string" && candidate.lead_id.length > 0));
}

export function prospectDeletionProtectionMessage(
  prospect: Pick<ProspectDeletionRow, "status" | "lead_id">,
): string | null {
  return prospect.status === "converted" || prospect.lead_id
    ? CONVERTED_PROSPECT_DELETE_MESSAGE
    : null;
}

export async function deleteProspectRecords(
  db: Db,
  businessId: string,
  requestedIds: string[],
): Promise<number> {
  const ids = Array.from(new Set(requestedIds));
  if (ids.length === 0) return 0;

  const { data: rows, error: lookupError } = await db
    .from("prospects")
    .select("id, status, lead_id")
    .in("id", ids)
    .eq("business_id", businessId);
  if (lookupError || !Array.isArray(rows)) throw new Error("Prospect deletion could not be checked.");

  if (rows.length !== ids.length || !rows.every(validDeletionRow)) {
    throw new Error("Prospect deletion could not be checked.");
  }
  const foundIds = new Set(rows.map((row: ProspectDeletionRow) => row.id));
  if (foundIds.size !== rows.length || foundIds.size !== ids.length || ids.some((id) => !foundIds.has(id))) {
    throw new Error("One or more prospects were not found or unavailable.");
  }
  if (rows.some((row: ProspectDeletionRow) => prospectDeletionProtectionMessage(row))) {
    throw new Error(CONVERTED_PROSPECT_DELETE_MESSAGE);
  }

  const { data: deleted, error: deleteError } = await db
    .from("prospects")
    .delete()
    .in("id", ids)
    .eq("business_id", businessId)
    .select("id");
  if (deleteError || !Array.isArray(deleted)) throw new Error("Prospects could not be deleted.");
  if (deleted.length !== ids.length || !deleted.every((row: unknown) => !!row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string")) {
    throw new Error("Prospect deletion could not be confirmed.");
  }
  const deletedIds = new Set(deleted.map((row: { id: string }) => row.id));
  if (deletedIds.size !== deleted.length || deletedIds.size !== ids.length || ids.some((id) => !deletedIds.has(id))) {
    throw new Error("Prospect deletion could not be confirmed.");
  }
  return deletedIds.size;
}
