// Create a standalone EAS input. Never archive this repository or a local preview directory.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p)));
const { expo } = read("app.json"),
  { version } = read("src/field-preview/version.json");
const { ios, android } = read("eas.json").submit.production;
if (
  expo.ios.bundleIdentifier !== "com.kireihq.app" ||
  expo.android.package !== expo.ios.bundleIdentifier ||
  ios.ascAppId !== "6773209964" ||
  android.track !== "internal" ||
  expo.extra.eas.projectId !== "3b4cb8dc-1952-4a78-89e4-e8d987868f86"
)
  throw Error("Verify store identities");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kirei-stores-"));
const write = (p, v) =>
  fs.writeFileSync(
    path.join(dir, p),
    typeof v === "string" ? v : JSON.stringify(v, null, 2),
  );
for (const p of [
  "assets/icon.png",
  "assets/adaptive-icon.png",
  "assets/splash.png",
  "src/field-preview/App.tsx",
  "src/field-preview/Chat.tsx",
  "src/field-preview/Navigation.tsx",
  "src/field-preview/version.json",
  "field-preview/Import.tsx",
  "field-preview/snapshot.mjs",
  "field-preview/reader.mjs",
  "babel.config.js",
  "tsconfig.json",
  "package-lock.json",
]) {
  const file = path.join(root, p);
  if (!fs.lstatSync(file).isFile()) throw Error(p);
  fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
  fs.copyFileSync(file, path.join(dir, p));
}
const {
  name,
  version: pkgVersion,
  dependencies,
  devDependencies,
} = read("package.json");
write("package.json", {
  name,
  version: pkgVersion,
  private: true,
  main: "index.js",
  dependencies,
  devDependencies,
});
write(".npmrc", "legacy-peer-deps=true\n");
write(
  ".easignore",
  "node_modules/\n.expo/\ndist*/\n.env*\n*.p8\n*.p12\njobs.json\nplay-service-account.json\n",
);
write(
  "index.js",
  `import React from 'react'
import {registerRootComponent} from 'expo'
import Import from './field-preview/Import'
import {project} from './field-preview/snapshot.mjs'
import {readJobs} from './field-preview/reader.mjs'
registerRootComponent(()=>React.createElement(Import,{readJobs,parse:raw=>project(JSON.parse(raw))}))`,
);
write("app.json", {
  expo: {
    name: "Kirei Field Test",
    owner: expo.owner,
    slug: expo.slug,
    version,
    extra: { eas: expo.extra.eas },
    icon: expo.icon,
    splash: expo.splash,
    userInterfaceStyle: "light",
    newArchEnabled: true,
    updates: { enabled: false, checkAutomatically: "NEVER" },
    ios: {
      bundleIdentifier: expo.ios.bundleIdentifier,
      supportsTablet: true,
      infoPlist: { ITSAppUsesNonExemptEncryption: false },
    },
    android: {
      package: expo.android.package,
      adaptiveIcon: expo.android.adaptiveIcon,
    },
  },
});
write("eas.json", {
  cli: { appVersionSource: "remote" },
  build: {
    fieldtest: {
      distribution: "store",
      environment: "preview",
      autoIncrement: true,
      env: { EXPO_NO_CLIENT_ENV_VARS: "1", EXPO_NO_DOTENV: "1" },
      android: { buildType: "app-bundle" },
    },
  },
  submit: {
    fieldtest: {
      ios: { ascAppId: ios.ascAppId, appleTeamId: ios.appleTeamId },
      android: { track: "internal" },
    },
  },
});
console.log(dir);
