const ALLOWED_PHONE_CHARS = /^\+?[0-9 ()-]+$/;

function hasBalancedParentheses(value: string): boolean {
  let depth = 0;
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (depth < 0 || depth > 1) return false;
  }
  return depth === 0;
}

/**
 * Normalise only unambiguous phone formatting. Local numbers stay local and
 * international numbers keep their leading `+`; no country is inferred.
 */
export function normalizeOptionalPhone(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw new Error("Enter a valid phone number.");

  const phone = value.trim();
  if (!phone) return null;
  if (phone.length > 40 || !ALLOWED_PHONE_CHARS.test(phone) || !hasBalancedParentheses(phone)) {
    throw new Error("Enter a valid phone number.");
  }

  const normalized = phone.replace(/[ ()-]/g, "");
  const digits = normalized.startsWith("+") ? normalized.slice(1) : normalized;
  if (digits.length < 6 || digits.length > 15 || !/^\d+$/.test(digits)) {
    throw new Error("Enter a valid phone number.");
  }
  if (normalized.startsWith("+") && digits.startsWith("0")) {
    throw new Error("Enter a valid phone number.");
  }
  if (/^(\d)\1+$/.test(digits)) throw new Error("Enter a valid phone number.");
  return normalized;
}
