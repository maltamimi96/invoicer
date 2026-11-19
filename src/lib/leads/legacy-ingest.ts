import type { LeadIntakeInput } from "./intake-input";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export interface LegacyLeadReceipt extends Record<string, unknown> {
  id: string;
  business_id: string;
}

/** Compatibility adapter for the existing upsert_lead RPC. */
export async function ingestLegacyLead(
  db: Db,
  context: { businessId: string; userId: string },
  input: LeadIntakeInput,
): Promise<LegacyLeadReceipt> {
  let result: { data: unknown; error: unknown };
  try {
    result = await db.rpc("upsert_lead", {
      p_business_id: context.businessId,
      p_user_id: context.userId,
      p_name: input.name,
      p_email: input.email,
      p_phone: input.phone,
      p_address: null,
      p_suburb: input.suburb,
      p_service: input.service,
      p_property_type: input.propertyType,
      p_timing: input.timing,
      p_notes: input.notes,
      p_source: input.source,
      p_source_ref: input.utmSource,
    }).single();
  } catch {
    throw new Error("Lead ingest failed");
  }

  const { data, error } = result;

  if (error) {
    throw new Error("Lead ingest failed");
  }
  if (!data || typeof data !== "object") {
    throw new Error("Lead ingest returned no lead id");
  }
  const row = data as Record<string, unknown>;
  if (typeof row.id !== "string" || !row.id.trim()) {
    throw new Error("Lead ingest returned no lead id");
  }
  if (row.business_id !== context.businessId) {
    throw new Error("Lead ingest returned a mismatched business");
  }
  return { id: row.id as string, business_id: context.businessId };
}
