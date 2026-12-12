import { expect, test, type Page } from "@playwright/test";

/** Next.js renders a hidden route announcer with role="alert"; match only the app's own alerts. */
const appAlert = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');


test("root opens the workspace start page", async ({ page }) => {
  await page.goto("/");
  // Depending on test order the user may already have a workspace.
  await expect(page).toHaveURL(/\/(start|p\/[0-9a-f-]{36}\/team)$/);
});

const PAGES: [string, string | RegExp][] = [
  ["Dashboard", /Good to see you/],
  ["Your team", "Great work starts with a great team."],
  ["Kanban", "Kanban"],
  ["Feedback", "Feedback"],
  ["Team calendar", "Team Calendar"],
  ["Job descriptions", "Job descriptions"],
  ["AI employees", "Your people. Their context."],
  ["Tools", "Tools"],
  ["Approvals", "Approvals"],
  ["Activity", "Activity"],
  ["Reports", "Reports"],
  ["Knowledge", "Knowledge"],
];

test("every sidebar item opens its page and marks itself active", async ({ page }) => {
  await page.goto("/p/northstar/team");
  const nav = page.getByRole("navigation");
  for (const [label, heading] of PAGES) {
    await nav.getByRole("link", { name: label, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    await expect(nav.getByRole("link", { name: label, exact: true })).toHaveAttribute("aria-current", "page");
  }
});

test("sidebar collapses and expands", async ({ page }) => {
  await page.goto("/p/northstar");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.getByRole("complementary", { name: "Main navigation" })).toHaveClass(/collapsed/);
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(page.getByRole("complementary", { name: "Main navigation" })).not.toHaveClass(/collapsed/);
});

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("project pages redirect to login", async ({ page }) => {
    await page.goto("/p/northstar/kanban");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("login rejects a wrong password, signs in, and signs out", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(process.env.E2E_EMAIL!);
    await page.getByLabel("Password").fill("not-the-right-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(appAlert(page)).toHaveText("Wrong email or password.");
    await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/(start|p\/[0-9a-f-]{36}\/team)$/);
    await page.goto("/p/northstar/team");

    await page.locator(".account-btn").click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto("/p/northstar/team");
    await expect(page).toHaveURL(/\/login$/);
  });
});

test("pages render without console errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  for (const path of ["", "/team", "/kanban", "/employees", "/employees/nadia", "/employees/quinn", "/employees/new", "/approvals", "/activity", "/reports", "/calendar"]) {
    await page.goto(`/p/northstar${path}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1); // one h1 per page
  }
  expect(errors).toEqual([]);
});
