import { normalizeContactInput } from "@/lib/contacts/input";

const REST_LEAD_SOURCES = new Set([
  "landing-page", "website", "referral", "telegram", "email", "phone", "manual",
]);

const MAX_BODY_BYTES = 32 * 1024;
const FIELD_LIMITS: Record<string, number> = {
  name: 200,
  phone: 100,
  email: 320,
  suburb: 200,
  service: 500,
  property_type: 200,
  timing: 200,
  notes: 10_000,
  source: 100,
  utm_source: 500,
  utm_medium: 500,
  utm_campaign: 500,
};

export class LeadIntakeInputError extends Error {}

export interface LeadIntakeInput {
  name: string;
  phone: string | null;
  email: string | null;
  suburb: string | null;
  service: string | null;
  propertyType: string | null;
  timing: string | null;
  notes: string | null;
  source: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
}

interface ParseOptions {
  defaultSource: string;
  restSourceCompatibility?: boolean;
}

function optionalString(source: Record<string, unknown>, field: string): string | null {
  const value = source[field];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new LeadIntakeInputError(`${field} must be a string or null`);
  if (value.length > FIELD_LIMITS[field]) {
    throw new LeadIntakeInputError(`${field} is too long`);
  }
  return value.trim() ? value : null;
}

/** Parse the runtime boundary shared by REST and MCP lead creation. */
export function parseLeadIntakeInput(input: unknown, options: ParseOptions): LeadIntakeInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new LeadIntakeInputError("Request body must be a JSON object");
  }
  if (new TextEncoder().encode(JSON.stringify(input)).byteLength > MAX_BODY_BYTES) {
    throw new LeadIntakeInputError("Request body is too large");
  }
  const source = input as Record<string, unknown>;
  if (typeof source.name !== "string") {
    throw new LeadIntakeInputError(source.name == null ? "name is required" : "name must be a string");
  }
  if (!source.name.trim()) throw new LeadIntakeInputError("name is required");
  if (source.name.length > FIELD_LIMITS.name) throw new LeadIntakeInputError("name is too long");

  const rawSourceValue = optionalString(source, "source");
  const rawSource = rawSourceValue?.trim() || options.defaultSource;
  const normalizedSource = options.restSourceCompatibility && !REST_LEAD_SOURCES.has(rawSource)
    ? "landing-page"
    : rawSource;
  const requestedUtmSource = optionalString(source, "utm_source");
  let contacts: ReturnType<typeof normalizeContactInput>;
  try {
    contacts = normalizeContactInput({
      email: optionalString(source, "email"),
      phone: optionalString(source, "phone"),
    });
  } catch (error) {
    throw new LeadIntakeInputError(error instanceof Error ? error.message : "Invalid contact details");
  }

  return {
    name: source.name,
    phone: contacts.phone ?? null,
    email: contacts.email ?? null,
    suburb: optionalString(source, "suburb"),
    service: optionalString(source, "service"),
    propertyType: optionalString(source, "property_type"),
    timing: optionalString(source, "timing"),
    notes: optionalString(source, "notes"),
    source: normalizedSource,
    utmSource: requestedUtmSource ?? (normalizedSource !== rawSource ? rawSource : null),
    utmMedium: optionalString(source, "utm_medium"),
    utmCampaign: optionalString(source, "utm_campaign"),
  };
}

