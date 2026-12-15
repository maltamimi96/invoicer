const approvedPilotOrigins = require("./pilot-origins.json");

const LIVE_DATABASE_HOST = "huwlasrvbtbyxvmmfpwm.supabase.co";
const LIVE_WEB_DOMAINS = ["kireihq.com", "invoicer.crownroofers.com.au"];

function readOrigin(value, name) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Kirei Pilot requires ${name} to be an explicit HTTPS origin.`);
  }
  if (
    url.protocol !== "https:" || url.username || url.password || url.port ||
    url.pathname !== "/" || url.search || url.hash || !url.hostname.includes(".")
  ) {
    throw new Error(`Kirei Pilot requires ${name} to be an explicit HTTPS origin.`);
  }
  const hostname = url.hostname.replace(/\.$/, "");
  if (
    hostname === LIVE_DATABASE_HOST ||
    LIVE_WEB_DOMAINS.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))
  ) {
    throw new Error(`Kirei Pilot cannot use a live Kirei origin in ${name}.`);
  }
  return url;
}

function checkOrigin(actual, approved, field) {
  if (readOrigin(approved, `approved ${field}`).origin !== approved) {
    throw new Error(`Use the canonical approved ${field} without a trailing slash.`);
  }
  if (readOrigin(actual, field).origin !== approved) {
    throw new Error(`Kirei Pilot ${field} must match its approved test origin.`);
  }
}

function readPublicSupabaseKey(key, ref) {
  if (typeof key === "string" && /^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return;
  try {
    const segments = key.split(".");
    const claims = JSON.parse(Buffer.from(segments[1], "base64url").toString("utf8"));
    if (segments.length === 3 && claims.role === "anon" && claims.ref === ref) return;
  } catch {
    // Reject missing or malformed keys without printing them.
  }
  throw new Error("Kirei Pilot requires a public Supabase key for the approved test project.");
}

function configureApp(config, env, approved) {
  const pilot = env.EXPO_PUBLIC_KIREI_PILOT === "1";
  if (env.EAS_BUILD_PROFILE && (env.EAS_BUILD_PROFILE === "pilot") !== pilot) {
    throw new Error("The EAS build profile and Kirei Pilot mode must agree.");
  }
  if (!pilot) return config;
  if (!approved.app || !approved.supabase) {
    throw new Error("Kirei Pilot cannot build until both test origins are verified and pinned.");
  }

  const database = env.EXPO_PUBLIC_SUPABASE_URL;
  const app = env.EXPO_PUBLIC_APP_URL;
  checkOrigin(database, approved.supabase, "Supabase URL");
  checkOrigin(app, approved.app, "web API URL");

  const databaseHost = readOrigin(database, "Supabase URL").hostname;
  const ref = /^([a-z]{20})\.supabase\.co$/.exec(databaseHost)?.[1];
  if (!ref) throw new Error("Kirei Pilot requires the approved Supabase project directly.");
  readPublicSupabaseKey(env.EXPO_PUBLIC_SUPABASE_ANON_KEY, ref);

  return {
    ...config,
    name: "Kirei Pilot",
    scheme: "kirei-pilot",
    ios: { ...config.ios, bundleIdentifier: "com.kireihq.app.pilot" },
    android: { ...config.android, package: "com.kireihq.app.pilot" },
    updates: { enabled: false, checkAutomatically: "NEVER" },
  };
}
module.exports = ({ config }) => configureApp(config, process.env, approvedPilotOrigins);
module.exports.configureApp = configureApp;
