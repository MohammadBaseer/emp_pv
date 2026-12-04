import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";

test("a platform admin suspends an organization and disables an account, then restores both", async ({ page, browser }) => {
  const suffix = randomBytes(4).toString("hex");
  const orgName = `Hold ${suffix}`;
  const email = `held-${suffix}@example.test`;
  const password = randomBytes(12).toString("hex");

  await page.goto("/admin?tab=customers");
  await page.getByLabel("Organization name").fill(orgName);
  await page.getByLabel("Owner's email").fill(email);
  await page.getByRole("button", { name: "Create organization and invite owner" }).click();
  const link = await page.getByLabel("Owner invitation link").inputValue();

  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, storageState: { cookies: [], origins: [] } });
  const owner = await context.newPage();
  await owner.goto(link);
  await owner.getByLabel("Your name").fill("Hana Held");
  await owner.getByLabel("Choose a password").fill(password);
  await owner.getByLabel("Repeat password").fill(password);
  await owner.getByRole("button", { name: "Create account and join" }).click();
  await owner.getByLabel("Project name").fill("Launch");
  await owner.getByRole("button", { name: "Create workspace" }).click();
  await expect(owner).toHaveURL(/\/p\/[0-9a-f-]{36}\/team$/);

  await page.getByRole("button", { name: `Suspend ${orgName}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Suspend" }).click();
  await expect(page.getByTestId("org-row").filter({ hasText: orgName })).toContainText("Suspended");
  await owner.reload();
  await expect(owner.getByText("This organization is suspended.")).toBeVisible();
  await page.getByRole("button", { name: `Reactivate ${orgName}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Reactivate" }).click();
  await expect(page.getByRole("button", { name: `Suspend ${orgName}` })).toBeVisible();

  await page.getByRole("tab", { name: "Users" }).click();
  await page.getByLabel("Search users").fill(email);
  await page.getByRole("button", { name: `Disable ${email}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Disable" }).click();
  await expect(page.getByTestId("user-row")).toContainText("Disabled");

  await owner.reload();
  await expect(owner).toHaveURL(/\/login/);
  await owner.getByLabel("Email").fill(email);
  await owner.getByLabel("Password").fill(password);
  await owner.getByRole("button", { name: "Sign in" }).click();
  await expect(owner.getByText("This account is disabled.")).toBeVisible();

  await page.getByRole("button", { name: `Enable ${email}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Enable" }).click();
  await expect(page.getByRole("button", { name: `Disable ${email}` })).toBeVisible();
  await owner.getByRole("button", { name: "Sign in" }).click();
  await expect(owner).toHaveURL(/\/(start|p\/)/);
});
