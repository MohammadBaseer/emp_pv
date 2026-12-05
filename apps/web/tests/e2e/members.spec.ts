import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const nav = (page: Page, name: string) => page.getByRole("navigation").getByRole("link", { name, exact: true }).click();

test("roles change, members are removed, and projects are renamed, archived and restored", async ({ page, browser }) => {
  const suffix = randomBytes(4).toString("hex");
  const orgName = `Uswah ${suffix}`;
  const email = `mate-${suffix}@example.test`;

  // An owner with their own organization and one project.
  await page.goto("/admin?tab=customers");
  await page.getByLabel("Organization name").fill(orgName);
  await page.getByLabel("Owner's email").fill(`boss-${suffix}@example.test`);
  await page.getByRole("button", { name: "Create organization and invite owner" }).click();
  const ownerLink = await page.getByLabel("Owner invitation link").inputValue();

  const join = async (url: string, name: string) => {
    const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, storageState: { cookies: [], origins: [] } });
    const joined = await context.newPage();
    await joined.goto(url);
    const password = randomBytes(12).toString("hex");
    await joined.getByLabel("Your name").fill(name);
    await joined.getByLabel("Choose a password").fill(password);
    await joined.getByLabel("Repeat password").fill(password);
    await joined.getByRole("button", { name: "Create account and join" }).click();
    await expect(joined).toHaveURL(/\/(start|p\/)/);
    return joined;
  };

  const owner = await join(ownerLink, "Bo Boss");
  await owner.getByLabel("Project name").fill("Launch");
  await owner.getByRole("button", { name: "Create workspace" }).click();
  await nav(owner, "Members");
  await owner.getByLabel("Email").fill(email);
  await owner.getByRole("button", { name: "Create invitation link" }).click();
  const mate = await join(await owner.getByLabel("Invitation link").inputValue(), "Mo Mate");

  // The only owner cannot leave.
  await owner.reload();
  await owner.getByRole("button", { name: "Leave" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Leave" }).click();
  await expect(owner.getByText("An organization needs an owner.")).toBeVisible();

  await owner.getByLabel("Role of Mo Mate").selectOption("viewer");
  await expect(owner.getByText("Mo Mate is now viewer")).toBeVisible();
  await owner.reload();
  await expect(owner.getByLabel("Role of Mo Mate")).toHaveValue("viewer");
  await owner.getByRole("button", { name: "Remove Mo Mate" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(owner.getByTestId("member-row")).toHaveCount(1);
  expect((await (await mate.request.get("/api/v1/me")).json()).organizations).toEqual([]);

  // Rename, then archive the only project and bring it back from the start page.
  await nav(owner, "Projects");
  await owner.getByRole("button", { name: "Rename Launch" }).click();
  await owner.getByLabel("New project name").fill("Relaunch");
  await owner.getByRole("button", { name: "Save" }).click();
  await expect(owner.getByTestId("project-row")).toContainText("Relaunch");
  await owner.getByRole("button", { name: "Archive Relaunch" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Archive" }).click();
  await expect(owner).toHaveURL(/\/start$/);
  await owner.getByRole("button", { name: "Restore Relaunch" }).click();
  await expect(owner).toHaveURL(/\/p\/[0-9a-f-]{36}\/team$/);
});
