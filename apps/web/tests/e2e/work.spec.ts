import { expect, test, type Page } from "@playwright/test";

/** Next.js renders a hidden route announcer with role="alert"; match only the app's own alerts. */
const appAlert = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');


test("a task runs, waits for approval, and lands in review after approval", async ({ page }) => {
  await page.goto("/p/northstar/kanban");
  await page.getByRole("button", { name: "New task" }).click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  await dialog.getByRole("button", { name: "Create task" }).click();
  await expect(dialog.getByText("A title is required.")).toBeVisible();
  await dialog.getByLabel("Title").fill("Post release notes to Slack");
  await dialog.getByLabel("Assignee").selectOption("nadia");
  await dialog.getByLabel("Start work right away").check();
  await dialog.getByRole("button", { name: "Create task" }).click();

  await expect(page.getByTestId("column-waiting_approval").getByText("Post release notes to Slack")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("navigation").getByLabel("1 pending")).toBeVisible();

  await page.getByRole("navigation").getByRole("link", { name: /Approvals/ }).click();
  const card = page.getByTestId("approval-card");
  await expect(card).toContainText("Nadia wants to call Slack → post_message");
  await card.getByLabel("Content to send (you can edit it)").fill("Release 1.4 is live. Notes in Notion.");
  await card.getByRole("button", { name: "Approve edited" }).click();
  await expect(page.getByText("Nothing to approve")).toBeVisible();
  await expect(page.getByText("Recently decided")).toBeVisible();

  await page.getByRole("navigation").getByRole("link", { name: "Kanban" }).click();
  const reviewCard = page.getByTestId("column-needs_review").getByText("Post release notes to Slack");
  await expect(reviewCard).toBeVisible({ timeout: 10_000 });
  await reviewCard.click();
  const drawer = page.getByRole("dialog", { name: /Task NS-/ });
  await expect(drawer.getByTestId("run")).toContainText("Approved — called Slack → post_message");
  await expect(drawer.getByTestId("run")).toContainText("Delivered result for review");
  await drawer.getByRole("button", { name: "Accept" }).click();
  await drawer.getByRole("button", { name: "Close task" }).click();
  await expect(page.getByTestId("column-done").getByText("Post release notes to Slack")).toBeVisible();
});

test("rejecting an approval fails the task and it can be retried", async ({ page }) => {
  await page.goto("/p/northstar/kanban");
  await page.getByRole("button", { name: "New task" }).click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  await dialog.getByLabel("Title").fill("Email the beta list");
  await dialog.getByLabel("Assignee").selectOption("nadia");
  await dialog.getByLabel("Start work right away").check();
  await dialog.getByRole("button", { name: "Create task" }).click();
  // Navigate in-app: a full reload cancels simulated runs that are still in flight.
  await expect(page.getByTestId("column-waiting_approval").getByText("Email the beta list")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("navigation").getByRole("link", { name: /Approvals/ }).click();
  await page.getByTestId("approval-card").getByRole("button", { name: "Reject" }).click();
  await page.getByRole("navigation").getByRole("link", { name: "Kanban" }).click();
  const card = page.getByTestId("column-todo").locator(".task-card", { hasText: "Email the beta list" });
  await expect(card.getByText("Failed")).toBeVisible();
  await card.click();
  const drawer = page.getByRole("dialog", { name: /Task NS-/ });
  await expect(drawer).toContainText("Action rejected by Alex");
  await drawer.getByRole("button", { name: "Retry" }).click();
  await expect(drawer.getByText("Attempt 2")).toBeVisible();
});

test("dragging a card to In progress starts the assignee's run", async ({ page }) => {
  await page.goto("/p/northstar/kanban");
  await page.getByTestId("task-2").dragTo(page.getByTestId("column-in_progress"));
  const card = page.getByTestId("column-in_progress").getByTestId("task-2");
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByRole("dialog", { name: "Task NS-2" }).getByText("Priya picked up the task")).toBeVisible();
});

test("tasks open from the URL and can be commented on and deleted", async ({ page }) => {
  await page.goto("/p/northstar/kanban?task=task-5");
  const drawer = page.getByRole("dialog", { name: "Task NS-5" });
  await expect(drawer.getByLabel("Task title")).toHaveValue("Investigate 500s on /invoices");
  await expect(drawer.getByRole("button", { name: "Start work" })).toBeDisabled();
  await drawer.getByLabel("Add a comment").fill("Probably the PDF renderer");
  await drawer.getByRole("button", { name: "Comment" }).click();
  await expect(drawer.getByText("Probably the PDF renderer")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await page.getByTestId("task-5").click();
  await drawer.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog", { name: "Delete this task?" }).getByRole("button", { name: "Delete task" }).click();
  await expect(page.getByTestId("task-5")).toHaveCount(0);
});

test("activity rollback asks for confirmation", async ({ page }) => {
  await page.goto("/p/northstar/activity");
  const row = page.getByTestId("activity-row").filter({ hasText: "Nadia · Posted the weekly beta status" });
  await row.getByRole("button", { name: "Rollback" }).click();
  const dialog = page.getByRole("dialog", { name: "Confirm rollback" });
  await expect(dialog).toContainText("Posted the weekly beta status to #eng");
  await dialog.getByRole("button", { name: "Confirm rollback" }).click();
  await expect(row.getByText("Rolled back")).toBeVisible();
  await expect(page.getByText("Rolled back: Posted the weekly beta status to #eng")).toBeVisible();
});

test("the kill switch stops everyone and blocks new runs", async ({ page }) => {
  await page.goto("/p/northstar/kanban");
  await page.getByRole("button", { name: /Alex/ }).click();
  await page.getByRole("menuitem", { name: "Stop all employees" }).click();
  await expect(appAlert(page)).toContainText("All AI employees are stopped");
  await page.getByTestId("task-2").click();
  await page.getByRole("dialog", { name: "Task NS-2" }).getByRole("button", { name: "Start work" }).click();
  await expect(page.getByText("All employees are stopped (kill switch is on)")).toBeVisible();
  await page.getByRole("dialog", { name: "Task NS-2" }).getByRole("button", { name: "Close task" }).click();
  await appAlert(page).getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByText("All AI employees are stopped")).toHaveCount(0);
});

test("tools can be disconnected, which removes employee access", async ({ page }) => {
  await page.goto("/p/northstar/tools");
  await page.getByTestId("integration-figma").getByRole("button", { name: "Disconnect" }).click();
  await expect(page.getByRole("dialog")).toContainText("Jonas, Esme, Finn will lose access to Figma.");
  await page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).click();
  await expect(page.getByTestId("integration-figma").getByText("Not connected")).toBeVisible();
  await page.getByTestId("integration-figma").getByRole("button", { name: "Connect" }).click();
  await expect(page.getByTestId("integration-figma").getByText("Connected")).toBeVisible();
});

test("feedback converts into a backlog task", async ({ page }) => {
  await page.goto("/p/northstar/feedback");
  await page.getByRole("option", { name: /invoice page takes forever/ }).click();
  await page.getByLabel("Assign to").selectOption("theo");
  await page.getByRole("button", { name: "Convert to task" }).click();
  await page.getByRole("link", { name: /NS-\d+/ }).click();
  await expect(page.getByRole("dialog", { name: /Task NS-/ }).getByLabel("Assignee")).toHaveValue("theo");
});

test("knowledge accepts URLs and finishes indexing", async ({ page }) => {
  await page.goto("/p/northstar/knowledge");
  await expect(page.getByRole("button", { name: "Add URL" })).toBeDisabled();
  await page.getByLabel("Page URL").fill("https://docs.example.com/billing");
  await page.getByRole("button", { name: "Add URL" }).click();
  const row = page.getByTestId("knowledge-row").filter({ hasText: "billing" });
  await expect(row.getByText("Indexing…")).toBeVisible();
  await expect(row.getByText("Ready")).toBeVisible({ timeout: 5_000 });
});

test("changes persist across reloads and reset restores the demo", async ({ page }) => {
  await page.goto("/p/northstar/employees/theo");
  await page.getByRole("button", { name: "Add memory" }).click();
  await page.getByLabel("New memory").fill("Persist me");
  await page.getByRole("button", { name: "Save memory" }).click();
  await page.waitForTimeout(300); // saves are debounced
  await page.reload();
  await expect(page.getByText("Persist me")).toBeVisible();
  await page.getByRole("button", { name: /Alex/ }).click();
  await page.getByRole("menuitem", { name: "Reset demo data" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Reset" }).click();
  await expect(page.getByText("Persist me")).toHaveCount(0);
});

test("dashboard surfaces items that need attention", async ({ page }) => {
  await page.goto("/p/northstar");
  await expect(page.getByTestId("kpi-Waiting for you")).toContainText("1");
  await page.getByRole("link", { name: "Open" }).first().click();
  await expect(page.getByRole("dialog", { name: "Task NS-3" })).toBeVisible();
});

test("the board shows overall progress and where the work is", async ({ page }) => {
  await page.goto("/p/northstar/kanban");
  await expect(page.getByTestId("overall-progress")).toContainText(/\d+ of \d+ tasks done/);
  await expect(page.getByRole("list", { name: "Workflow stages" }).locator("[aria-current=step]")).toHaveCount(1);
  await page.getByTestId("task-2").click();
  await page.getByLabel("Status", { exact: true }).selectOption("done");
  await page.getByRole("button", { name: "Close task" }).click();
  await expect(page.getByTestId("column-done").getByTestId("task-2")).toContainText("Completed");
  await expect(page.getByTestId("celebration")).toHaveClass(/burst/);
});

test("a long column shows three cards and folds the rest", async ({ page }) => {
  await page.goto("/p/northstar/kanban");
  const column = page.getByTestId("column-backlog");
  for (const title of ["Fourth card", "Fifth card"]) {
    await column.getByRole("button", { name: "Add task to Backlog" }).click();
    await page.getByLabel("Title", { exact: true }).fill(title);
    await page.getByRole("button", { name: "Create task" }).click();
  }
  // Adding a card opens the column, so the new card is seen.
  await expect(column.locator(".task-card")).toHaveCount(4);
  await column.getByRole("button", { name: "Show less" }).click();
  await expect(column.locator(".task-card")).toHaveCount(3);
  await column.getByRole("button", { name: "+1 more task" }).click();
  await expect(column.getByText("Fifth card")).toBeVisible();
});
