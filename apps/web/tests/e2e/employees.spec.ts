import { expect, test, type Page } from "@playwright/test";

/** Next.js renders a hidden route announcer with role="alert"; match only the app's own alerts. */
const appAlert = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');


test("hire wizard validates each step and adds the employee to the team", async ({ page }) => {
  await page.goto("/p/northstar/employees");
  await page.getByRole("link", { name: "Hire employee" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hire an AI employee");

  await page.getByRole("button", { name: "Continue" }).click();
  await expect(appAlert(page)).toHaveText("Choose a role to start from.");
  await page.getByRole("radio", { name: /Customer Support Agent/ }).click();
  await page.getByRole("button", { name: "Continue" }).click();

  await page.getByRole("button", { name: "Continue" }).click();
  await expect(appAlert(page)).toHaveText("Give your teammate a name.");
  await page.getByLabel("Name").fill("Nadia");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(appAlert(page)).toHaveText("Someone on the team already has this name.");
  await page.getByLabel("Name").fill("Mila");
  await expect(page.getByLabel("Job title")).toHaveValue("Customer Support Agent");
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByLabel("Mission")).toHaveValue("Answer customers quickly and accurately.");
  await page.getByRole("button", { name: "Add responsibility" }).click();
  await page.getByLabel("Responsibility 4", { exact: true }).fill("Keep the FAQ up to date.");
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("switch", { name: "Grant Gmail" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("switch", { name: "Grant Linear" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Monthly budget (USD)").fill("0");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(appAlert(page)).toHaveText("Set a monthly budget above 0.");
  await page.getByLabel("Monthly budget (USD)").fill("75");
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { name: "Customer Support Agent" })).toBeVisible();
  await expect(page.getByText("Keep the FAQ up to date.")).toBeVisible();
  await page.getByRole("button", { name: /Approve job description & hire/ }).click();

  await expect(page).toHaveURL(/\/p\/northstar\/employees\/emp-/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mila");
  await expect(page.getByText(/Joined the Northstar team as Customer Support Agent after Alex approved job description version 1/)).toBeVisible();
  await page.getByRole("navigation").getByRole("link", { name: "Your team" }).click();
  await expect(page.getByTestId("org-chart").getByText("Mila", { exact: true })).toBeVisible();
});

test("memories can be added, edited, pinned and deleted", async ({ page }) => {
  await page.goto("/p/northstar/employees/theo");
  await page.getByRole("button", { name: "Add memory" }).click();
  await page.getByLabel("New memory").fill("Alex likes PRs under 300 lines");
  await page.getByRole("button", { name: "Save memory" }).click();
  const list = page.getByTestId("memory-list");
  await expect(list.locator(".timeline-item").first()).toContainText("Alex likes PRs under 300 lines");
  const item = list.locator(".timeline-item").first(); // newest unpinned memory is listed first
  await expect(item.getByText("Added by you")).toBeVisible();

  await item.getByRole("button", { name: "Edit" }).click();
  await item.getByLabel("Edit memory").fill("Alex likes PRs under 200 lines");
  await item.getByRole("button", { name: "Save" }).click();
  const edited = list.locator(".timeline-item", { hasText: "under 200 lines" });
  await expect(edited.getByText(/^Edited /)).toBeVisible();
  await edited.getByRole("button", { name: "Pin" }).click();
  await expect(edited.getByText("Pinned")).toBeVisible();

  await edited.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(list.getByText("under 200 lines")).toHaveCount(0);
});

test("tool access toggles per employee and shows approval rules", async ({ page }) => {
  await page.goto("/p/northstar/employees/nadia?tab=tools");
  const github = page.getByTestId("tool-github");
  await expect(github.getByText("No access")).toBeVisible();
  await github.getByRole("switch").click();
  await expect(github.getByText("Allowed")).toBeVisible();
  await github.getByLabel("Approval").selectOption("always");
  await page.reload();
  await expect(page.getByTestId("tool-github").getByLabel("Approval")).toHaveValue("always");
});

test("job description: edit a draft, submit and approve a new version", async ({ page }) => {
  await page.goto("/p/northstar/employees/nadia?tab=job");
  await expect(page.getByTestId("jd-status")).toHaveText("v1 · Approved");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  const editor = page.getByLabel("Job description markdown");
  await editor.fill("# Engineering Lead\n\n## Mission\n\nWe basically just need to ship the beta.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByTestId("jd-status")).toHaveText("v2 · Draft");
  await page.getByRole("button", { name: "Submit for approval" }).click();
  await expect(page.getByTestId("jd-status")).toHaveText("v2 · Pending approval");
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByTestId("jd-status")).toHaveText("v2 · Approved");
  await expect(page.getByRole("heading", { name: "Engineering Lead" })).toBeVisible();
  await page.getByRole("tab", { name: "Long-term memory" }).click();
  await expect(page.getByText("Alex approved job description version 2.")).toBeVisible();
});

test("refine with AI rewrites the selected text", async ({ page }) => {
  await page.goto("/p/northstar/job-descriptions/jd-ux");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  const editor = page.getByLabel("Job description markdown");
  await editor.fill("we basically just need to test it");
  await editor.selectText();
  await page.getByRole("button", { name: "Refine with AI" }).click();
  // Nothing changes until the suggestion is accepted.
  await expect(page.getByRole("region", { name: "AI suggestion" })).toContainText("We need to test it.");
  await expect(editor).toHaveValue("we basically just need to test it");
  await page.getByRole("button", { name: "Use suggestion" }).click();
  await expect(editor).toHaveValue("We need to test it.");
});

test("job description: written as it looks, saved as Markdown", async ({ page }) => {
  await page.goto("/p/northstar/job-descriptions/jd-ux");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const rich = page.getByRole("textbox", { name: "Job description text" });
  await rich.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("Mission");
  await page.getByRole("button", { name: "Heading", exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("we basically just need to test it");
  await expect(rich.getByRole("heading", { name: "Mission" })).toBeVisible();
  // The same text as Markdown, and back again.
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  await expect(page.getByLabel("Job description markdown")).toHaveValue(/## Mission\s+we basically just need to test it/);
  await page.getByRole("button", { name: "Rich text" }).click();
  // Refine only the selected line.
  await rich.getByText("we basically just need to test it").click({ clickCount: 3 });
  await page.getByRole("button", { name: "Refine with AI" }).click();
  await page.getByRole("button", { name: "Use suggestion" }).click();
  await expect(rich).toContainText("We need to test it.");
  await expect(rich.getByRole("heading", { name: "Mission" })).toBeVisible();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("heading", { name: "Mission" })).toBeVisible();
  await expect(page.getByText("We need to test it.")).toBeVisible();
});

test("pause and resume an employee", async ({ page }) => {
  await page.goto("/p/northstar/employees/priya");
  await page.getByRole("button", { name: "Pause" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Pause" }).click();
  await expect(page.getByTestId("employee-status-line")).toHaveText(/Paused/);
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(page.getByTestId("status-priya")).toContainText("Working");
});

test("fire an employee with task reassignment, then rehire", async ({ page }) => {
  await page.goto("/p/northstar/employees/jonas");
  await page.getByRole("button", { name: "Fire" }).click();
  const dialog = page.getByRole("dialog", { name: "Fire Jonas?" });
  await dialog.getByLabel(/Reassign 2 open tasks to/).selectOption("theo");
  await dialog.getByRole("button", { name: "Fire Jonas" }).click();
  await expect(page.getByTestId("employee-status-line")).toHaveText("Fired · no longer on the org chart and cannot be called");
  await expect(page.getByRole("tab", { name: "Computer" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Call" })).toHaveCount(0);

  await page.goto("/p/northstar/employees/theo?tab=tasks");
  await expect(page.getByText("Accessibility audit of settings page")).toBeVisible();
  await page.goto("/p/northstar/team");
  await expect(page.getByTestId("org-node-jonas")).toHaveCount(0);

  await page.goto("/p/northstar/employees/quinn");
  await page.getByRole("button", { name: "Rehire" }).click();
  await page.getByRole("dialog").getByLabel("Reports to").selectOption("nadia");
  await page.getByRole("dialog").getByRole("button", { name: "Rehire" }).click();
  await expect(page.getByRole("button", { name: "Call" })).toBeVisible();
  await page.goto("/p/northstar/team");
  await expect(page.getByTestId("org-node-quinn")).toBeVisible();
});

test("employee list filters and searches", async ({ page }) => {
  await page.goto("/p/northstar/employees");
  await expect(page.locator("tbody tr")).toHaveCount(5);
  await page.getByRole("button", { name: "Fired", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.getByTestId("employee-row-quinn")).toBeVisible();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page.getByLabel("Show subagents").check();
  await expect(page.locator("tbody tr")).toHaveCount(13);
  await page.getByLabel("Search employees").fill("devops");
  await expect(page.locator("tbody tr")).toHaveCount(1);
});

test("computer starts, enables relay and stops", async ({ page }) => {
  await page.goto("/p/northstar/employees/nadia?tab=computer");
  await expect(page.getByTestId("computer-screen")).toContainText("Nadia's computer is off");
  await page.getByRole("button", { name: "Start computer" }).click();
  await expect(page.getByTestId("computer-screen")).toContainText("Terminal");
  await page.getByRole("switch", { name: "Relay mode" }).click();
  await expect(page.getByTestId("computer-screen")).toContainText("relay: waiting for work");
  await page.getByRole("button", { name: "Stop computer" }).click();
  await expect(page.getByTestId("computer-screen")).toContainText("Nadia's computer is off");
});
