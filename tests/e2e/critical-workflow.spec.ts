import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

test.beforeEach(async ({ page, baseURL }) => {
  const localOrigin = new URL(baseURL!).origin;
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === localOrigin ? route.continue() : route.abort(),
  );
});

test("visitor can choose a product path and reach authentication", async ({ page }, testInfo) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Run the work, not the paperwork." })).toBeVisible();

  await page.getByRole("link", { name: "I run a trade business" }).click();
  await expect(page).toHaveURL(/\/trades$/);
  await expect(page.getByRole("main")).toBeVisible();

  await page.goto("/auth/login");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await page.getByLabel("Email").fill("");
  await page.getByRole("textbox", { name: "Password" }).fill("short");
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.getByText("Enter a valid email", { exact: true })).toBeVisible();
  await expect(page.getByText("Password must be at least 6 characters", { exact: true })).toBeVisible();
  await page.addStyleTag({ content: "*{caret-color:transparent!important} html{scroll-behavior:auto!important}" });
  await expect(page).toHaveScreenshot("login-validation.png", { fullPage: true });
  const artifacts = path.resolve(process.env.AGENCY_ARTIFACTS || "test-results");
  mkdirSync(artifacts, { recursive: true });
  await page.screenshot({ path: path.join(artifacts, `kirei-login-${testInfo.project.name}.png`), fullPage: true });
});

test("password visibility and recovery navigation are keyboard-operable", async ({ page }) => {
  await page.goto("/auth/login");
  const password = page.getByRole("textbox", { name: "Password" });
  await password.fill("synthetic-password");
  await page.getByRole("button", { name: "Show password" }).focus();
  await page.keyboard.press("Enter");
  await expect(password).toHaveAttribute("type", "text");
  await expect(page.getByRole("button", { name: "Hide password" })).toBeFocused();

  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(/\/auth\/forgot-password$/);
  await expect(page.getByRole("heading")).toBeVisible();
});
