import { resolveMobileOrigin } from "./pilot-origin";

export const APP_URL =
  resolveMobileOrigin(process.env.EXPO_PUBLIC_APP_URL, "app") || "https://kireihq.com";
