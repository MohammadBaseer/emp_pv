import { expect, test } from "@playwright/test";
import { codeFor } from "./totp";

test.use({ storageState: { cookies: [], origins: [] } });

const EMAIL = "twofactor@example.test";
const PASSWORD = "tess-test-password-1";

async function signInWithPassword(page: import("@playwright/test").Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("two-factor sign-in is turned on, asked for, used with a backup code, and turned off", async ({ page }) => {
  await signInWithPassword(page);
  await expect(page).not.toHaveURL(/login/);
  await page.goto("/account/security");
  await expect(page.getByRole("heading", { name: "Security" })).toBeVisible();

  // Turning it on asks for the password, then proves the app works with a first code.
  await page.getByLabel("Your password").fill("not-the-password");
  await page.getByRole("button", { name: "Set up two-factor sign-in" }).click();
  await expect(page.locator(".error-text")).toContainText("password is not right");
  await page.getByLabel("Your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Set up two-factor sign-in" }).click();
  await expect(page.getByAltText("Setup picture for the authenticator app")).toBeVisible();
  const key = (await page.locator("code").innerText()).trim();
  await page.getByLabel(/Enter the 6-digit code/).fill("000000");
  await page.getByRole("button", { name: "Turn it on" }).click();
  await expect(page.locator(".error-text")).toContainText("not right");
  await page.getByLabel(/Enter the 6-digit code/).fill(codeFor(key));
  await page.getByRole("button", { name: "Turn it on" }).click();
  await expect(page.getByRole("status")).toContainText("Two-factor sign-in is on");
  const backup = (await page.getByRole("list", { name: "Backup codes" }).getByRole("listitem").allInnerTexts()).map((t) => t.trim());
  expect(backup).toHaveLength(10);
  await page.getByRole("button", { name: "I saved them" }).click();

  // A new sign-in needs the code after the password.
  await page.context().clearCookies();
  await signInWithPassword(page);
  await expect(page.getByRole("heading", { name: "Second step" })).toBeVisible();
  await page.getByLabel("Code").fill("000000");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".error-text")).toContainText("not right");
  await page.getByLabel("Code").fill(codeFor(key));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).not.toHaveURL(/login/);

  // A backup code works once.
  await page.context().clearCookies();
  await signInWithPassword(page);
  await page.getByRole("button", { name: "Use a backup code instead" }).click();
  await page.getByLabel("Backup code").fill(backup[0]);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).not.toHaveURL(/login/);
  await page.context().clearCookies();
  await signInWithPassword(page);
  await page.getByRole("button", { name: "Use a backup code instead" }).click();
  await page.getByLabel("Backup code").fill(backup[0]);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".error-text")).toContainText("not right");

  // Turning it off asks for the password again; afterwards the password alone is enough.
  await page.getByLabel("Code").or(page.getByLabel("Backup code")).fill(backup[1]);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).not.toHaveURL(/login/);
  await page.goto("/account/security");
  await page.getByLabel("Your password, to change this").fill(PASSWORD);
  await page.getByRole("button", { name: "Turn it off" }).click();
  await expect(page.getByText("It is off now.")).toBeVisible();
  await page.context().clearCookies();
  await signInWithPassword(page);
  await expect(page).not.toHaveURL(/login/);
});
