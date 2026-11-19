const MAX_EMAIL_LENGTH = 254;

function isReasonableEmail(email: string): boolean {
  const parts = email.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || !domain || local.length > 64 || domain.length > 253) return false;
  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) return false;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;

  const labels = domain.split(".");
  if (labels.length < 2 || labels.at(-1)!.length < 2) return false;
  return labels.every((label) =>
    label.length <= 63 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label),
  );
}

/**
 * Normalise an optional contact email at every write boundary.
 * `undefined` means "not supplied"; blank strings deliberately clear it.
 */
export function normalizeOptionalEmail(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw new Error("Enter a valid email address.");

  const email = value.trim();
  if (!email) return null;
  if (email.length > MAX_EMAIL_LENGTH || !isReasonableEmail(email)) {
    throw new Error("Enter a valid email address.");
  }
  return email.toLowerCase();
}
