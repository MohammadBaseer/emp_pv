import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";

test("an owner sees the organization overview, renames it and reads the history", async ({ page, browser }) => {
  const suffix = randomBytes(4).toString("hex");
  const orgName = `Org ${suffix}`;

  await page.goto("/admin?tab=customers");
  await page.getByLabel("Organization name").fill(orgName);
  await page.getByLabel("Owner's email").fill(`org-${suffix}@example.test`);
  await page.getByRole("button", { name: "Create organization and invite owner" }).click();
  const link = await page.getByLabel("Owner invitation link").inputValue();

  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, storageState: { cookies: [], origins: [] } });
  const owner = await context.newPage();
  await owner.goto(link);
  const password = randomBytes(12).toString("hex");
  await owner.getByLabel("Your name").fill("Ora Owner");
  await owner.getByLabel("Choose a password").fill(password);
  await owner.getByLabel("Repeat password").fill(password);
  await owner.getByRole("button", { name: "Create account and join" }).click();
  await owner.getByLabel("Project name").fill("Launch");
  await owner.getByRole("button", { name: "Create workspace" }).click();

  await owner.getByRole("navigation").getByRole("link", { name: "Organization", exact: true }).click();
  await expect(owner.getByTestId("org-total")).toHaveCount(8);
  await expect(owner.getByTestId("org-total").filter({ hasText: "Members" })).toContainText("1");

  await owner.getByRole("tab", { name: "Settings" }).click();
  await owner.getByLabel("Organization name").fill(`${orgName} Labs`);
  await owner.getByRole("button", { name: "Save name" }).click();
  await expect(owner.getByRole("button", { name: /Switch project/ })).toContainText(`${orgName} Labs`);

  await owner.getByRole("tab", { name: "History" }).click();
  await expect(owner.getByTestId("history-row").filter({ hasText: "Renamed the organization" })).toContainText(`${orgName} Labs`);
});
