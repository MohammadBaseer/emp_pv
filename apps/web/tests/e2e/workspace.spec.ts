import { expect, test } from "@playwright/test";

test("a real workspace is created and its employees are saved in the database", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/start");
  await page.getByLabel("Organization name").fill("Acme");
  await page.getByLabel("Project name").fill("Launch");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}\/team$/);
  await expect(page.getByText("No teammates yet")).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Main navigation" })).toContainText("Acme");
  const base = page.url().replace(/\/team$/, "");

  await page.goto(`${base}/employees/new`);
  const next = page.getByRole("button", { name: /Next|Continue/ });
  await page.getByRole("radio", { name: /Fullstack Engineer/ }).click();
  await next.click();
  await page.getByLabel(/name/i).first().fill("Robin");
  for (let i = 0; i < 4; i++) await next.click();
  await page.getByRole("button", { name: /hire/i }).last().click();
  await expect(page).toHaveURL(/\/employees\/[0-9a-f-]{36}/);

  // A teammate with no reports yet still offers a way to hire from the team page.
  const profile = page.url();
  await page.goto(`${base}/team`);
  await expect(page.getByRole("link", { name: "Hire a teammate reporting to Robin" })).toBeVisible();
  await page.goto(profile);

  // The job description from the wizard is saved, and an edit goes through approval.
  await page.goto(`${profile.split("?")[0]}?tab=job`);
  await expect(page.getByTestId("jd-status")).toContainText("v1 · Approved");
  await page.getByRole("button", { name: "Edit Markdown" }).click();
  await page.getByLabel("Job description markdown").fill("# Platform Engineer\n\n## Mission\n\nKeep the platform healthy.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByTestId("jd-status")).toContainText("v2 · Draft");
  await page.getByRole("button", { name: "Submit for approval" }).click();
  await expect(page.getByRole("button", { name: "Edit Markdown" })).toHaveCount(0);
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByTestId("jd-status")).toContainText("v2 · Approved");
  await page.reload();
  await expect(page.getByTestId("jd-status")).toContainText("v2 · Approved");
  await page.goto(`${base}/job-descriptions`);
  await expect(page.getByText("Keep the platform healthy.")).toBeVisible();
  await expect(page.getByText("Platform Engineer", { exact: true })).toBeVisible();
  await page.goto(profile);

  await page.getByRole("button", { name: "Pause" }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Pause" }).click();
  await expect(page.getByTestId("employee-status-line")).toContainText("Paused");

  // A reload reads from the API, not from browser storage.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Robin");
  await expect(page.getByTestId("employee-status-line")).toContainText("Paused");

  for (const path of ["", "/team", "/kanban", "/employees", "/tools", "/job-descriptions", "/approvals", "/activity", "/calendar", "/knowledge", "/feedback"]) {
    await page.goto(`${base}${path}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  }
  for (const tab of ["job", "tools", "chats", "computer", "tasks", "settings"]) {
    await page.goto(`${base}/employees`);
    await page.getByRole("link", { name: "Details" }).first().click();
    await expect(page).toHaveURL(/\/employees\/[0-9a-f-]{36}/);
    await page.goto(`${page.url().split("?")[0]}?tab=${tab}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Robin");
  }

  // A second project whose name gives the same key still gets created, with its own empty team.
  await page.goto(`${base}/team`);
  const trigger = page.getByRole("button", { name: /^Switch project/ });
  const dialog = page.getByRole("dialog", { name: "Switch project" });
  await trigger.click();
  await dialog.getByRole("button", { name: "New project" }).click();
  await dialog.getByLabel("Project name").fill("Launch");
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByText("No teammates yet")).toBeVisible();
  const second = page.url();

  // Switching shows that project's own employees, and /start returns to the last one opened.
  await trigger.click();
  const projects = dialog.getByRole("button", { name: /LAUN/ });
  await expect(projects).toHaveCount(2);
  await dialog.getByLabel("Search projects").fill("nothing like this");
  await expect(projects).toHaveCount(0);
  await dialog.getByLabel("Search projects").fill("laun");
  await dialog.getByRole("button", { name: /LAUN$/ }).click();
  await expect(page).toHaveURL(`${base}/team`);
  await expect(page.getByText("Robin").first()).toBeVisible();
  await page.goto("/start");
  await expect(page).toHaveURL(`${base}/team`);
  expect(second).not.toBe(`${base}/team`);

  // The demo is untouched.
  await page.goto("/p/northstar/team");
  await expect(page.getByText("Nadia").first()).toBeVisible();
  expect(errors).toEqual([]);
});
