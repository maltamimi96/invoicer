import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
const root = process.argv[2];
const read = (p) => fs.readFileSync(path.join(root, p));
const json = (p) => JSON.parse(read(p));
const { expo } = json("app.json"),
  eas = json("eas.json");
const live = process.argv.includes("--testflight");
assert.equal(expo.updates.enabled, live);
for (const name of ["expo-audio", "expo-image-picker", "expo-notifications"])
  assert(expo.plugins.some((p) => p[0] === name));
for (const key of [
  "NSMicrophoneUsageDescription",
  "NSPhotoLibraryUsageDescription",
  "NSCameraUsageDescription",
])
  assert(expo.ios.infoPlist[key]);
for (const name of ["expo-document-picker", "expo-sharing", "expo-file-system"])
  assert(json("package.json").dependencies[name]);
assert.equal(
  expo.runtimeVersion,
  live ? "kirei-field-messaging-r2" : undefined,
);
assert.equal(
  expo.updates.url,
  live ? "https://u.expo.dev/3b4cb8dc-1952-4a78-89e4-e8d987868f86" : undefined,
);
assert.equal(expo.updates.checkAutomatically, live ? "ON_LOAD" : "NEVER");
assert.equal(eas.build.fieldtest.environment, "preview");
assert.equal(expo.version, json("src/field-preview/version.json").version);
assert.equal(expo.ios.bundleIdentifier, "com.kireihq.app");
assert.equal(expo.android.package, "com.kireihq.app");
assert.equal(eas.submit.fieldtest.android.track, "internal");
assert.equal(eas.submit.fieldtest.ios.ascAppId, "6773209964");
assert.deepEqual(Object.keys(eas.build), ["fieldtest"]);
assert.equal(
  eas.build.fieldtest.channel,
  live ? "field-testflight" : undefined,
);
assert.equal(json("package.json").main, "index.js");
for (const f of fs.readdirSync(root))
  assert(
    !/^(\.env|.*\.p8|.*credentials|play-service-account|jobs\.json)/.test(f),
  );
for (const dir of ["src", "field-preview"])
  for (const f of fs.readdirSync(path.join(root, dir), { recursive: true }))
    assert(!f.endsWith("jobs.json"));
for (const os of ["ios", "android"]) {
  const bundle = read(
    "dist-" +
      os +
      "/" +
      json("dist-" + os + "/metadata.json").fileMetadata[os].bundle,
  );
  assert(bundle.length > 100000);
  const source = bundle.toString("latin1");
  const approved = process.argv.includes("--testflight")
    ? "https://huwlasrvbtbyxvmmfpwm.supabase.co"
    : "https://field-test.invalid";
  assert(expo.ios.infoPlist.NSFaceIDUsageDescription.includes("Face ID"));
  assert(source.includes("kirei.field.v2.refresh"));
  assert(
    !source.includes("/api/mcp") &&
      !source.includes("sb_secret_") &&
      !source.includes("service_role"),
  );
  assert.equal(
    source.includes("sb_publishable_"),
    process.argv.includes("--testflight"),
  );
  assert(source.includes(approved));
  assert(
    source.includes("work_order_updates") &&
      source.includes("related_work_order_id"),
  );
  assert(!/inv_[0-9a-f]{32}/.test(source));
  assert(
    !/WO-\d{3,}|huwlasrvbtbyxvmmfpwm|kireihq\.com|\/Users\/|EXPO_PUBLIC_SUPABASE|invoicer\.crownroofers/.test(
      source.replaceAll(approved, ""),
    ),
  );
  console.log(os, "isolated bundle passed");
}
