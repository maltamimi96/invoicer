import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

const requireConfig = createRequire(import.meta.url);
const { configureApp } = requireConfig("../../mobile/app.config.js");
const ordinary = requireConfig("../../mobile/app.json").expo;
const pinned = requireConfig("../../mobile/pilot-origins.json");
const profile = requireConfig("../../mobile/eas.json");
const approved = {
  app: "https://pilot.example.test",
  supabase: "https://aaaaaaaaaaaaaaaaaaaa.supabase.co",
};
const validEnv = {
  EAS_BUILD_PROFILE: "pilot",
  EXPO_PUBLIC_KIREI_PILOT: "1",
  EXPO_PUBLIC_APP_URL: approved.app,
  EXPO_PUBLIC_SUPABASE_URL: approved.supabase,
  EXPO_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_synthetic_fixture",
};

describe("mobile pilot build", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("preserves the production configuration and refuses a crossed build profile", () => {
    expect(configureApp(ordinary, { EAS_BUILD_PROFILE: "production" }, pinned)).toBe(ordinary);
    expect(() => configureApp(ordinary, { ...validEnv, EAS_BUILD_PROFILE: "production" }, approved))
      .toThrow("must agree");
    expect(() => configureApp(ordinary, { EAS_BUILD_PROFILE: "pilot" }, approved))
      .toThrow("must agree");
  });

  it("blocks installation builds until the test origins are pinned", () => {
    expect(() => configureApp(ordinary, validEnv, { app: null, supabase: null }))
      .toThrow("verified and pinned");
  });

  it.each([
    ["missing web endpoint", { EXPO_PUBLIC_APP_URL: undefined }, approved],
    ["insecure web origin", { EXPO_PUBLIC_APP_URL: "http://pilot.example.test" }, approved],
    ["web URL includes a path", { EXPO_PUBLIC_APP_URL: approved.app + "/api" }, approved],
    ["different project", { EXPO_PUBLIC_SUPABASE_URL: "https://bbbbbbbbbbbbbbbbbbbb.supabase.co" }, approved],
    ["live web origin even if approved", { EXPO_PUBLIC_APP_URL: "https://kireihq.com" }, { ...approved, app: "https://kireihq.com" }],
    ["live database even if approved", { EXPO_PUBLIC_SUPABASE_URL: "https://huwlasrvbtbyxvmmfpwm.supabase.co" }, { ...approved, supabase: "https://huwlasrvbtbyxvmmfpwm.supabase.co" }],
    ["missing public key", { EXPO_PUBLIC_SUPABASE_ANON_KEY: undefined }, approved],
    ["server secret key", { EXPO_PUBLIC_SUPABASE_ANON_KEY: "sb_secret_synthetic_fixture" }, approved],
  ] as const)("rejects %s", (_name, overrides, origins) => {
    expect(() => configureApp(ordinary, { ...validEnv, ...overrides }, origins)).toThrow();
  });

  it("sets an installable profile without reusing the live app identity or updates", () => {
    const config = configureApp(ordinary, validEnv, approved);
    expect(config.name).toBe("Kirei Pilot");
    expect(config.scheme).toBe("kirei-pilot");
    expect(config.ios.bundleIdentifier).toBe("com.kireihq.app.pilot");
    expect(config.android.package).toBe("com.kireihq.app.pilot");
    expect(config.updates).toEqual({ enabled: false, checkAutomatically: "NEVER" });
    expect(profile.build.pilot).toMatchObject({
      distribution: "internal", env: { EXPO_PUBLIC_KIREI_PILOT: "1" },
      ios: { simulator: false }, android: { buildType: "apk" },
    });
    expect(profile.build.pilot.channel).toBeUndefined();
    expect(profile.submit.pilot).toBeUndefined();
  });

  it("prevents a pilot runtime from falling back to the live web or data origin", async () => {
    vi.stubEnv("EXPO_PUBLIC_KIREI_PILOT", "1");
    vi.stubEnv("EXPO_PUBLIC_APP_URL", undefined);
    await expect(import("../../mobile/src/lib/app-url")).rejects.toThrow("approved test origins");
    const { resolveMobileOrigin } = await import("../../mobile/src/lib/pilot-origin");
    expect(() => resolveMobileOrigin("https://kireihq.com", "supabase")).toThrow("approved test origins");
  });
});
