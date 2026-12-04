import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";

test("the platform dashboard shows totals, organizations, projects, invitations and settings", async ({ page }) => {
  const suffix = randomBytes(4).toString("hex");
  const orgName = `Dash ${suffix}`;
  const email = `dash-${suffix}@example.test`;

  await page.goto("/admin");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
  await expect(page.getByTestId("total")).toHaveCount(4);
  await page.getByTestId("total").filter({ hasText: "Organizations" }).click();
  await expect(page).toHaveURL(/tab=customers$/);

  await page.getByLabel("Organization name").fill(orgName);
  await page.getByLabel("Owner's email").fill(email);
  await page.getByRole("button", { name: "Create organization and invite owner" }).click();
  await page.getByLabel("Search organizations").fill(suffix);
  await expect(page.getByTestId("org-row")).toHaveCount(1);
  await page.getByRole("button", { name: orgName, exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: orgName })).toBeVisible();
  await page.getByRole("button", { name: `Resend owner invitation to ${email}` }).click();
  await expect(page.getByLabel("Resent owner link")).toHaveValue(/\/invite\//);
  await page.getByRole("button", { name: `Revoke owner invitation to ${email}` }).click();
  await expect(page.getByRole("button", { name: `Revoke owner invitation to ${email}` })).toHaveCount(0);

  await page.getByRole("tab", { name: "Invitations" }).click();
  await page.getByLabel("Search organization invitations").fill(email);
  await page.getByLabel("Filter organization invitations").selectOption("revoked");
  await expect(page.getByTestId("organization-invitation-row").first()).toContainText(orgName);

  await page.getByRole("tab", { name: "Projects" }).click();
  await page.getByLabel("Search projects").fill("nothing-has-this-name");
  await expect(page.getByText("Nothing matches.")).toBeVisible();

  await page.getByRole("tab", { name: "Settings" }).click();
  await expect(page.getByTestId("setting-row").first()).toContainText("By invitation only");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
});
