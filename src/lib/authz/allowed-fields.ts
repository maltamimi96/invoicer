export function pickAllowedFields(
  input: unknown,
  allowed: readonly string[],
  label = "update",
): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error(`Invalid ${label} payload`);
  const source = input as Record<string, unknown>;
  const keys = Object.keys(source);
  const rejected = keys.find((key) => !allowed.includes(key));
  if (rejected) throw new Error(`Unsupported ${label} field: ${rejected}`);
  return Object.fromEntries(keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));
}
