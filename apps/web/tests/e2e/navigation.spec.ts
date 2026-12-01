import { expect, test, type Page } from "@playwright/test";

/** Next.js renders a hidden route announcer with role="alert"; match only the app's own alerts. */
const appAlert = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');


test("root redirects to the team page", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/p\/northstar\/team$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Great work starts with a great team.");
});

const PAGES: [string, string | RegExp][] = [
  ["Dashboard", /Good to see you/],
  ["Your team", "Great work starts with a great team."],
  ["Kanban", "Kanban"],
  ["Feedback", "Feedback"],
  ["Team calendar", "Team calendar"],
  ["Job descriptions", "Job descriptions"],
  ["AI employees", "Your people. Their context."],
  ["Tools", "Tools"],
  ["Approvals", "Approvals"],
  ["Activity", "Activity"],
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

test("login validates input and signs in", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Password").fill("short");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(appAlert(page)).toHaveText(/at least 8 characters/);
  await page.getByLabel("Password").fill("long-enough-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/p\/northstar\/team$/);
});

test("pages render without console errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  for (const path of ["", "/team", "/kanban", "/employees", "/employees/nadia", "/employees/quinn", "/employees/new", "/approvals", "/activity", "/calendar"]) {
    await page.goto(`/p/northstar${path}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1); // one h1 per page
  }
  expect(errors).toEqual([]);
});
