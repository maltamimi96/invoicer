import approved from "../../pilot-origins.json";

export function resolveMobileOrigin(
  configured: string | undefined,
  service: "app" | "supabase",
) {
  if (process.env.EXPO_PUBLIC_KIREI_PILOT !== "1") return configured;

  const expected: string | null = approved[service];
  if (!expected || configured?.replace(/\/$/, "") !== expected) {
    throw new Error("Kirei Pilot requires its approved test origins.");
  }
  return expected;
}
