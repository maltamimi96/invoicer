import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

const port = Number(process.env.AGENCY_PORT || 3100);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error(`AGENCY_PORT must be an unprivileged TCP port, received ${process.env.AGENCY_PORT}`);
}

const baseURL = `http://127.0.0.1:${port}`;
const artifactRoot = path.resolve(process.env.AGENCY_ARTIFACTS || "test-results");

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 30_000,
  expect: { timeout: 8_000, toHaveScreenshot: { animations: "disabled", maxDiffPixelRatio: 0.04, threshold: 0.25 } },
  snapshotPathTemplate: "{testDir}/__screenshots__/{arg}-{projectName}{ext}",
  outputDir: path.join(artifactRoot, "playwright"),
  reporter: [["line"], ["html", { outputFolder: path.join(artifactRoot, "playwright-report"), open: "never" }]],
  use: {
    baseURL,
    colorScheme: "light",
    locale: "en-AU",
    reducedMotion: "reduce",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 } },
    { name: "mobile-chromium", use: { ...devices["Pixel 7"], browserName: "chromium", deviceScaleFactor: 1 } },
  ],
  webServer: {
    command: `npm run dev -- --hostname 127.0.0.1 --port ${port}`,
    url: `${baseURL}/app-reachability`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic-local-browser-test-key",
      SUPABASE_URL: "http://127.0.0.1:1",
      SUPABASE_SERVICE_ROLE_KEY: "synthetic-local-browser-test-key",
    },
  },
});
