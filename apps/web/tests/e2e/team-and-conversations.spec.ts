import { expect, test } from "@playwright/test";

test("org chart shows the manager, three reports and their subagents", async ({ page }) => {
  await page.goto("/p/northstar/team");
  const chart = page.getByTestId("org-chart");
  for (const id of ["nadia", "theo", "priya", "jonas"]) await expect(chart.getByTestId(`org-node-${id}`)).toBeVisible();
  await expect(chart.getByTestId(/^subagent-/)).toHaveCount(8);
  await expect(page.getByText("4 voice-enabled teammates · 8 specialist subagents")).toBeVisible();
  await expect(chart.getByTestId("org-node-quinn")).toHaveCount(0); // fired employees leave the chart
});

test("project brief opens and can be edited", async ({ page }) => {
  await page.goto("/p/northstar/team");
  await page.getByRole("button", { name: "Project brief" }).click();
  const dialog = page.getByRole("dialog", { name: "Project brief" });
  await expect(dialog.getByRole("heading", { name: "Northstar private beta" })).toBeVisible();
  await dialog.getByRole("button", { name: "Edit brief" }).click();
  await dialog.getByLabel("Project brief").fill("# New brief\n\nShip it.");
  await dialog.getByRole("button", { name: "Save brief" }).click();
  await expect(dialog.getByRole("heading", { name: "New brief" })).toBeVisible();
});

test("a call with the manager can bring in a teammate and create a ticket", async ({ page }) => {
  await page.goto("/p/northstar/team");
  await page.getByRole("button", { name: "Call Nadia" }).click();
  const panel = page.getByRole("complementary", { name: "Conversation" });
  await expect(panel.getByText("Hey Alex! How is it going?")).toBeVisible();
  await expect(panel.getByText(/Listening · \d+:\d\d/)).toBeVisible();

  await panel.getByLabel("Message").fill("Good, thanks. Can you put Theo on the call, please?");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("Sure thing, on it.")).toBeVisible();
  await expect(panel.getByText(/Theo here\. Ready to help/)).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Team conversation" })).toBeVisible();

  await panel.getByLabel("Message").fill("Theo, please create a ticket to add CSV export to invoices");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText(/Created NS-7 “Add CSV export to invoices”/)).toBeVisible();

  await panel.getByRole("button", { name: "Mute" }).click();
  await expect(panel.getByText(/Muted ·/)).toBeVisible();
  await panel.getByRole("button", { name: "Hang up" }).click();
  await expect(panel.getByTestId("call-summary")).toContainText("1 tickets created");

  await page.getByRole("navigation").getByRole("link", { name: "Kanban" }).click();
  await expect(page.getByTestId("column-todo").getByText("Add CSV export to invoices")).toBeVisible();
});

test("the ticket button creates a task from the conversation", async ({ page }) => {
  await page.goto("/p/northstar/team");
  await page.getByRole("button", { name: "Chat with Priya" }).click();
  const panel = page.getByRole("complementary", { name: "Conversation" });
  await panel.getByLabel("Message").fill("The staging deploy is slow again");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText(/Want me to turn it into a ticket/)).toBeVisible();
  await panel.getByRole("button", { name: "Create ticket" }).click();
  const dialog = page.getByRole("dialog", { name: "Create a ticket from this conversation" });
  await expect(dialog.getByLabel("Title")).toHaveValue("The staging deploy is slow again");
  await dialog.getByRole("button", { name: "Create ticket" }).click();
  await expect(panel.getByText(/Created NS-\d+ “The staging deploy is slow again”/)).toBeVisible();
  await panel.getByRole("button", { name: "Close panel" }).click();
  await expect(panel).toHaveCount(0);
});

test("chat history lists conversations and can be archived", async ({ page }) => {
  await page.goto("/p/northstar/employees/nadia?tab=chats");
  await expect(page.getByRole("heading", { name: "Conversations with Nadia" })).toBeVisible();
  const first = page.getByRole("button", { name: /Can you put Theo on the call/ });
  await first.click();
  await expect(page.getByText("Hey Alex, Theo here.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Archive chat history" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Archive" }).click();
  await expect(page.getByText("Archived (2)")).toBeVisible();
  await expect(page.getByRole("button", { name: "Archive chat history" })).toBeDisabled();
});
