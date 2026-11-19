import { normalizeOptionalEmail } from "./email";
import { normalizeOptionalPhone } from "./phone";

/** Normalize optional contact fields before any create/import/update write. */
export function normalizeContactInput(input: { email?: unknown; phone?: unknown }) {
  return {
    email: normalizeOptionalEmail(input.email),
    phone: normalizeOptionalPhone(input.phone),
  };
}
