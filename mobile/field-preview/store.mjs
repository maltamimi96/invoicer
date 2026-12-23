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
// Allow only the public client configuration. The unsigned CI package has no live backend.
const release = process.argv.includes("--testflight");
const url = release ? process.env.FIELD_AUTH_URL : "https://field-test.invalid";
const publicKey = release ? process.env.FIELD_PUBLIC_KEY : "ci-placeholder";
if (
  release &&
  (url !== "https://huwlasrvbtbyxvmmfpwm.supabase.co" ||
    !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publicKey ?? ""))
)
  throw Error("Missing verified Kirei public client settings");
const prompt = "Use Face ID to unlock your Kirei account on this phone.";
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
  "src/field-preview/ScreenSafety.tsx",
  "src/field-preview/Inbox.tsx",
  "src/field-preview/FieldTools.tsx",
  "src/field-preview/roof.png",
  "src/field-preview/mark.png",
  "src/field-preview/kirei-logo-reverse.png",

  "src/field-preview/Chat.tsx",
  "src/field-preview/Navigation.tsx",
  "src/field-preview/version.json",
  "field-preview/Account.tsx",
  "field-preview/portraits.ts",
  "src/field-preview/ProfilePhoto.tsx",
  "src/field-preview/PortraitContext.ts",
  "field-preview/access.ts",
  "field-preview/session.ts",
  "field-preview/photo.ts",
  "field-preview/logo.ts",
  "field-preview/room.ts",
  "field-preview/staff.ts",
  "field-preview/messaging.ts",
  "field-preview/history.ts",
  "field-preview/recentText.ts",
  "src/field-preview/ChatMedia.tsx",
  "src/field-preview/MessageAlerts.tsx",
  "src/field-preview/conversationStore.ts",
  "src/field-preview/conversationStoreRules.ts",
  "src/field-preview/useTextOutbox.ts",
  "src/field-preview/playbackRules.ts",
  "src/field-preview/ChatOpening.tsx",
  "src/field-preview/ThreadBridge.tsx",
  "src/field-preview/RichThread.tsx",
  "src/field-preview/StaffChat.tsx",
  "src/field-preview/useChatTones.ts",
  "src/field-preview/toneRules.ts",
  "src/field-preview/chat-sent.wav",
  "src/field-preview/chat-received.wav",
  "src/field-preview/GlassHeader.tsx",
  "src/field-preview/Dispatch.tsx",
  "src/field-preview/dispatchRules.ts",
  "src/field-preview/Purchasing.tsx",
  "src/field-preview/materialIntent.ts",
  "src/field-preview/OrderWorksheet.tsx",
  "src/field-preview/orderExtraction.ts",
  "src/field-preview/purchasingRules.ts",
  "src/field-preview/JobFiles.tsx",
  "src/field-preview/JobRoom.tsx",
  "src/field-preview/QuickAdd.tsx",
  "src/field-preview/BusinessLogo.tsx",
  "src/field-preview/BrandLoading.tsx",
  "src/field-preview/Wallpaper.tsx",
  "src/field-preview/Swipe.tsx",
  "src/field-preview/useActivity.ts",
  "src/field-preview/activityRules.ts",
  "src/field-preview/swipeRules.ts",
  "src/field-preview/chatPreferences.ts",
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
  `import 'react-native-url-polyfill/auto'
import React from 'react'
import {registerRootComponent} from 'expo'
import Account from './field-preview/Account'
registerRootComponent(()=>React.createElement(Account,${JSON.stringify({ url, publicKey })}))`,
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
    ...(release
      ? {
          runtimeVersion: "kirei-field-messaging-r2",
          updates: {
            enabled: true,
            url: "https://u.expo.dev/3b4cb8dc-1952-4a78-89e4-e8d987868f86",
            checkAutomatically: "ON_LOAD",
            fallbackToCacheTimeout: 0,
          },
        }
      : { updates: { enabled: false, checkAutomatically: "NEVER" } }),
    plugins: [
      ["expo-secure-store", { faceIDPermission: prompt }],
      [
        "expo-audio",
        {
          microphonePermission:
            "Record a voice note to share in a Kirei conversation.",
        },
      ],
      [
        "expo-image-picker",
        {
          photosPermission: "Choose photos to attach to a Kirei message.",
          cameraPermission: "Take a photo to attach to a Kirei message.",
        },
      ],
      ["expo-notifications", { defaultChannel: "field-messages" }],
    ],
    ios: {
      bundleIdentifier: expo.ios.bundleIdentifier,
      supportsTablet: true,
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
        NSFaceIDUsageDescription: prompt,
        NSMicrophoneUsageDescription:
          "Record a voice note to share in a Kirei conversation.",
        NSPhotoLibraryUsageDescription:
          "Choose photos to attach to a Kirei message.",
        NSCameraUsageDescription: "Take a photo to attach to a Kirei message.",
      },
    },
    android: {
      package: expo.android.package,
      permissions: [
        "android.permission.RECORD_AUDIO",
        "android.permission.CAMERA",
        "android.permission.POST_NOTIFICATIONS",
      ],
      adaptiveIcon: expo.android.adaptiveIcon,
    },
  },
});
write("eas.json", {
  cli: { appVersionSource: "remote" },
  build: {
    fieldtest: {
      distribution: "store",
      ...(release ? { channel: "field-testflight" } : {}),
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
