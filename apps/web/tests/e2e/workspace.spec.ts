import { expect, test } from "@playwright/test";

/** A one-page PDF holding `text`; with none it stands for a scan. */
function tinyPdf(text: string): Buffer {
  const content = text ? `BT /F1 12 Tf 20 100 Td (${text}) Tj ET` : "";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const table = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return Buffer.from(pdf);
}

// The services' own sign-in pages are pretended: the browser is sent straight back with a code.
// A super admin enters the server's apps with Google, Slack, Linear and Notion; customers then sign in through them.
async function enterSignInApps(page: import("@playwright/test").Page) {
  await page.goto("/admin?tab=signin");
  for (const service of ["google", "slack", "linear", "notion"]) {
    const card = page.getByTestId(`sign-in-app-${service}`);
    await card.getByRole("button", { name: "Set up" }).click();
    await card.getByLabel("Client ID").fill(`${service}-id`);
    await card.getByLabel("Client secret").fill(`${service}-secret`);
    await card.getByRole("button", { name: "Save" }).click();
    await expect(card).toContainText(`Client ID: ${service}-id`);
  }
  // The secrets are never shown again.
  await expect(page.getByTestId("sign-in-apps")).not.toContainText("-secret");
}

async function pretendSignIns(page: import("@playwright/test").Page) {
  for (const pattern of ["https://slack.com/oauth/**", "https://linear.app/oauth/**", "https://api.notion.com/v1/oauth/authorize**"]) {
    await page.route(pattern, (route) => {
      const sent = new URL(route.request().url());
      const back = `${sent.searchParams.get("redirect_uri")}?code=good&state=${encodeURIComponent(sent.searchParams.get("state")!)}`;
      return route.fulfill({ status: 302, headers: { location: back } });
    });
  }
}

test("a real workspace is created and its employees are saved in the database", async ({ page, browser }) => {
  // A long journey: it passed 90 seconds on a busy machine.
  test.setTimeout(300_000);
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
  for (let i = 0; i < 3; i++) await next.click();
  // Everything asks first, until the level is raised at the end.
  await page.getByRole("radio", { name: /Suggest only/ }).check();
  await next.click();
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
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  await page.getByLabel("Job description markdown").fill("# Platform Engineer\n\n## Mission\n\nKeep the platform healthy.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByTestId("jd-status")).toContainText("v2 · Draft");
  await page.getByRole("button", { name: "Submit for approval" }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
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

  // Memories are saved in the database too.
  await page.getByRole("tab", { name: "Long-term memory" }).click();
  await page.getByRole("button", { name: "Add memory" }).click();
  await page.getByLabel("New memory").fill("Write in simple English");
  await page.getByRole("button", { name: "Save memory" }).click();
  await expect(page.getByTestId("memory-list")).toContainText("Write in simple English");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Edit memory").fill("Write short answers");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Pin" }).click();
  await page.reload();
  await expect(page.getByTestId("memory-list")).toContainText("Write short answers");
  await expect(page.getByTestId("memory-list")).toContainText("Pinned");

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

  // Tasks and comments are saved too.
  // Only active employees can be given new tasks.
  await page.goto(profile);
  await page.getByRole("button", { name: "Resume" }).first().click();
  await expect(page.getByTestId("employee-status-line")).not.toContainText("Paused");
  await page.goto(`${base}/kanban`);
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Ship the beta");
  await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Create task" }).click();
  await expect(page.getByTestId("column-todo")).toContainText("Ship the beta");
  await page.getByTestId("task-1").dragTo(page.getByTestId("column-in_progress"));
  await expect(page.getByTestId("column-in_progress")).toContainText("Ship the beta");
  await page.getByTestId("task-1").click();
  await page.getByLabel("Add a comment").fill("On track");
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("On track");
  await page.reload();
  await expect(page.getByRole("dialog")).toContainText("On track");
  await expect(page.getByTestId("column-in_progress")).toContainText("Ship the beta");
  // A project document is written once and given to later runs.
  const taskUrl = page.url();
  await page.goto(`${base}/knowledge`);
  await page.getByRole("button", { name: "New document" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Style guide");
  await page.getByLabel("Text", { exact: true }).fill("We write in British English.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("document-row")).toContainText("28 characters");
  await page.getByRole("button", { name: "Edit Style guide" }).click();
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("We write in British English.");
  await page.getByRole("button", { name: "Cancel" }).click();
  // The text of a PDF is shown for checking before anything is saved.
  // A web page is read for the form too; nothing is saved until Save.
  await page.getByRole("button", { name: "Add a web page" }).click();
  await page.getByLabel("Web address").fill("https://example.com/missing");
  await page.getByRole("button", { name: "Read page" }).click();
  await expect(page.getByText("The page answered with status 404.")).toBeVisible();
  await page.getByLabel("Web address").fill("https://example.com/handbook");
  await page.getByLabel("Web address").press("Enter");
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Company handbook");
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("Refunds take 5 days.");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("document-row")).toHaveCount(1);
  const file = page.getByLabel("Text or PDF file");
  await file.setInputFiles({ name: "Handbook.pdf", mimeType: "application/pdf", buffer: tinyPdf("We ship on Fridays") });
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Handbook");
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("We ship on Fridays");
  await page.getByRole("button", { name: "Cancel" }).click();
  await file.setInputFiles({ name: "Scan.pdf", mimeType: "application/pdf", buffer: tinyPdf("") });
  await expect(page.getByText("Scan.pdf has no text to take out")).toBeVisible();
  await file.setInputFiles({ name: "Broken.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf") });
  await expect(page.getByText("Broken.pdf could not be read as a PDF")).toBeVisible();
  await file.setInputFiles({ name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("# Notes") });
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("notes");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("document-row")).toHaveCount(2);
  await page.getByRole("button", { name: "Delete notes" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByTestId("document-row")).toHaveCount(1);
  // The search box shows the matching passage with the word marked, and opens the document.
  await page.getByLabel("Search documents").fill("british");
  await expect(page.getByTestId("search-hit")).toHaveCount(1);
  await expect(page.getByTestId("search-hit")).toContainText("Style guide");
  await expect(page.getByTestId("search-hit").locator("mark")).toHaveText("British");
  await page.getByLabel("Search documents").fill("unicorn");
  await expect(page.getByText("No document matches")).toBeVisible();
  await page.getByLabel("Search documents").fill("english");
  await page.getByTestId("search-hit").click();
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("We write in British English.");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByLabel("Search documents").fill("");
  await expect(page.getByTestId("document-row")).toHaveCount(1);
  await page.goto(taskUrl);

  // The employee (a fake model here) works on the task, and a person accepts the answer.
  // A second window follows along without reloading.
  const watcher = await page.context().newPage();
  await watcher.goto(`${base}/kanban`);
  await expect(watcher.getByTestId("task-1")).toBeVisible();
  await page.getByRole("button", { name: /Start work|Retry/ }).click();
  await page.getByRole("button", { name: "Cancel run" }).click();
  await expect(page.getByTestId("run")).toContainText("Cancelled");
  await page.getByRole("button", { name: /Start work|Retry/ }).click();
  await expect(watcher.getByTestId("working")).toBeVisible({ timeout: 10_000 });
  await expect(watcher.getByTestId("column-needs_review")).toContainText("Ship the beta", { timeout: 15_000 });
  await expect(watcher.getByTestId("working")).toHaveCount(0);
  await watcher.close();
  await expect(page.getByTestId("run").first()).toContainText("Here is the finished release plan.", { timeout: 15_000 });
  await expect(page.getByTestId("run").first()).toContainText("Nothing outside Uswah was changed");
  await expect(page.getByTestId("run").first()).toContainText("Given the document Style guide");
  await page.getByRole("button", { name: "Accept" }).click();
  await expect(page.getByTestId("column-done")).toContainText("Ship the beta");
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete task" }).click();
  await expect(page.getByTestId("task-1")).toHaveCount(0);

  // A private chat with an employee is answered and survives a reload.
  await page.goto(`${base}/team`);
  await expect(page.getByRole("button", { name: /^Call / })).toHaveCount(0);
  // The project brief is saved on the server and survives a reload.
  await page.getByRole("button", { name: "Project brief" }).click();
  await expect(page.getByRole("dialog")).toContainText("There is no brief yet.");
  await page.getByRole("button", { name: "Edit brief" }).click();
  await page.getByRole("textbox", { name: "Project brief" }).fill("# Plan\nShip the beta in March.");
  await page.getByRole("button", { name: "Save brief" }).click();
  await expect(page.getByText("Project brief saved")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Project brief" }).click();
  await expect(page.getByRole("dialog")).toContainText("Ship the beta in March.");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Chat with Robin" }).click();
  const panel = page.getByRole("complementary", { name: "Conversation" });
  await panel.getByLabel("Message", { exact: true }).fill("Are you there?");
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  // The answer is written piece by piece: the first part shows before the rest has arrived.
  await expect(page.getByTestId("streaming-answer")).toContainText("Here is the finished");
  await expect(page.getByTestId("streaming-answer")).not.toContainText("release plan.");
  await expect(page.getByTestId("transcript")).toContainText("Here is the finished release plan.", { timeout: 20_000 });
  await page.reload();
  await page.getByRole("button", { name: "Chat with Robin" }).click();
  await expect(page.getByTestId("transcript")).toContainText("Are you there?");
  // Archiving keeps the conversation, readable, and starts a new one; the archive can be deleted.
  await page.getByRole("button", { name: "Archive chat", exact: true }).click();
  await expect(page.getByTestId("transcript")).toContainText("Ask Robin a question.");
  await page.getByRole("button", { name: "Archived chats", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Are you there?");
  await expect(page.getByRole("dialog")).toContainText("Here is the finished release plan.");
  await page.getByRole("button", { name: "Delete archived chats" }).click();
  await page.getByRole("dialog").last().getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("No archived chats");
  await page.keyboard.press("Escape");
  // A second conversation is cleared outright.
  await panel.getByLabel("Message", { exact: true }).fill("Second question");
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByTestId("transcript")).toContainText("Second question");
  await expect(page.getByTestId("transcript")).toContainText("Here is the finished release plan.", { timeout: 20_000 });
  // The employee can suggest a task but cannot create one: the person reviews the prefilled form.
  await panel.getByLabel("Message", { exact: true }).fill("Please draft the release notes");
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  const suggestion = page.getByTestId("task-suggestion");
  await expect(suggestion).toContainText("Draft the release notes", { timeout: 20_000 });
  await expect(suggestion).toContainText("Nothing is created until you do it");
  await suggestion.getByRole("button", { name: "Review and create" }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Draft the release notes");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Clear chat" }).click();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(page.getByTestId("transcript")).toContainText("Ask Robin a question.");
  await page.getByRole("button", { name: "Close panel" }).click();

  // The bell tells what happened: earlier runs finished or asked for approval.
  await page.locator(".account-btn").click();
  await page.getByRole("menuitem", { name: /Notifications/ }).click();
  await expect(page.getByRole("list", { name: "Notifications" })).toContainText(/finished|waiting for your approval/);
  await page.getByRole("button", { name: "Mark all as read" }).click();
  await expect(page.getByRole("button", { name: "Mark all as read" })).toBeDisabled();
  await page.keyboard.press("Escape");

  // The feed keeps what happened; a deleted task has left it.
  await page.goto(`${base}/activity`);
  await expect(page.getByTestId("activity-row").filter({ hasText: "was hired" }).first()).toBeVisible();
  await expect(page.getByText("Ship the beta")).toHaveCount(0);
  await page.goto(`${base}/kanban`);

  // An employee asks for subtasks; they exist only after a person approves.
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Split the launch");
  await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByTestId("task-2").click();
  await page.getByRole("button", { name: "Start work" }).click();
  await page.getByRole("link", { name: "Review approval" }).click({ timeout: 20_000 });
  await expect(page.getByTestId("approval-card")).toContainText("Add 1 subtask");
  await page.getByLabel(/Subtasks to add/).fill("Draft the announcement\nTell the team");
  await page.getByRole("button", { name: "Approve edited" }).click();
  await expect(page.getByTestId("approval-card")).toHaveCount(0);
  await page.goto(`${base}/kanban`);
  await expect(page.getByTestId("column-backlog")).toContainText("Tell the team");
  await page.getByTestId("task-2").click();
  await expect(page.getByTestId("subtasks")).toContainText("Draft the announcement");

  // An employee asks to remember something; it is saved only after approval, as the person edited it.
  await page.goto(`${base}/kanban`);
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Learn our style");
  await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByText("Learn our style").click();
  await page.getByRole("button", { name: "Start work" }).click();
  await page.getByRole("link", { name: "Review approval" }).click({ timeout: 20_000 });
  await expect(page.getByTestId("approval-card")).toContainText("Remember 1 note");
  await page.getByLabel(/Notes Robin will get/).fill("The team likes very short answers");
  await page.getByRole("button", { name: "Approve edited" }).click();
  await expect(page.getByTestId("approval-card")).toHaveCount(0);
  await page.goto(`${profile.split("?")[0]}?tab=memory`);
  await expect(page.getByTestId("memory-list")).toContainText("The team likes very short answers");
  await expect(page.getByTestId("memory-list")).toContainText("preference");

  // GitHub is set up and connected with buttons. github.com is replaced by pages that send the browser straight back.
  const bounce = (to: string) => ({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(to)})</script>` });
  await page.route("https://github.com/settings/apps/new**", (route) => {
    const state = new URL(route.request().url()).searchParams.get("state")!;
    return route.fulfill(bounce(`${new URL(base).origin}/api/v1/github/app-created?code=c&state=${encodeURIComponent(state)}`));
  });
  await page.route("https://github.com/login/oauth/authorize**", (route) => {
    const asked = new URL(route.request().url()).searchParams;
    return route.fulfill(bounce(`${asked.get("redirect_uri")}?code=c&state=${encodeURIComponent(asked.get("state")!)}`));
  });
  await page.goto(`${base}/tools`);
  const githubWindow = page.getByRole("dialog", { name: "GitHub settings" });
  await page.getByRole("button", { name: "Set up GitHub" }).click();
  await githubWindow.getByRole("button", { name: "Continue on GitHub" }).click();
  await expect(githubWindow).toContainText("GitHub is set up");
  await githubWindow.getByRole("button", { name: "Connect GitHub" }).click();
  await expect(githubWindow).toContainText("GitHub authorized");
  await page.getByLabel("Search repositories").fill("web");
  await expect(page.getByTestId("repo-picker")).not.toContainText("acme/docs");
  await page.getByRole("checkbox", { name: "acme/web" }).check();
  await page.getByLabel("Branch for acme/web").selectOption("develop");
  await page.getByRole("button", { name: "Save selection" }).click();
  await expect(page.getByTestId("github-repo-acme/web")).toContainText("Private");
  await expect(page.getByLabel("Branch for acme/web")).toHaveValue("develop");
  await page.getByLabel("Branch for acme/web").selectOption("main");
  await expect(page.getByText("Branch saved")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("github-tool")).toContainText("Connected");
  await page.getByRole("button", { name: "GitHub settings" }).click();
  await expect(page.getByLabel("Branch for acme/web")).toHaveValue("main");
  await expect(githubWindow).toContainText("Last synced");
  await githubWindow.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "allows every" })).toBeVisible();

  // Each employee gets its own level of access, shown on its tab and in the list.
  await page.getByLabel("GitHub access for Robin").selectOption("read");
  await expect(page.getByTestId("github-access-Robin")).toContainText("Reads open issues in acme/web");
  await page.getByLabel("GitHub access for Robin").selectOption("write");
  await expect(page.getByTestId("github-access-Robin")).toContainText("Reads and drafts issues in acme/web");
  await page.goto(`${profile.split("?")[0]}?tab=tools`);
  await expect(page.getByLabel("GitHub access for Robin")).toHaveValue("write");
  // Reading web pages is switched on per employee, and stays on after a reload.
  const web = page.getByRole("switch", { name: "Web page access for Robin" });
  await expect(web).toHaveAttribute("aria-checked", "false");
  await web.click();
  await expect(page.getByTestId("web-access")).toContainText("Reads public pages whose addresses your team wrote");
  await page.reload();
  await expect(web).toHaveAttribute("aria-checked", "true");
  await web.click();
  await expect(web).toHaveAttribute("aria-checked", "false");
  await page.goto(`${base}/employees`);
  await expect(page.getByRole("img", { name: "GitHub: read and write" })).toBeVisible();

  // A drafted issue is created only after approval.
  await page.goto(`${base}/kanban`);
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Report the bug");
  await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByText("Report the bug").click();
  await page.getByRole("button", { name: "Start work" }).click();
  await page.getByRole("link", { name: "Review approval" }).click({ timeout: 20_000 });
  await expect(page.getByLabel("Issue title for acme/web")).toHaveValue("Login button does nothing");
  await expect(page.getByTestId("approval-card")).toContainText("created by the Uswah app");
  await page.getByLabel(/let Robin continue the task/).check();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("link", { name: "Open on GitHub" })).toBeVisible();
  await page.goto(`${base}/kanban`);
  await page.getByText("Report the bug").click();
  await expect(page.getByRole("dialog")).toContainText("Carried on after the approval.", { timeout: 30_000 });

  // The feed names who did what, filters by employee and links to the task.
  await page.goto(`${base}/activity`);
  await expect(page.getByTestId("activity-row").filter({ hasText: "approved a request on" }).first()).toContainText("Report the bug");
  await page.getByLabel("Filter by employee").selectOption({ label: "Robin" });
  await page.getByTestId("activity-row").filter({ hasText: "asked for approval on" }).first().getByRole("link", { name: /Report the bug/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Carried on after the approval.");
  await page.goto(base);
  await expect(page.getByTestId("activity-row")).toHaveCount(5);

  // Code access: the file is read, the change is shown against it, and a refusal stays on the card.
  await page.goto(`${base}/tools`);
  await page.getByRole("button", { name: "GitHub settings" }).click();
  await page.getByLabel("GitHub access for Robin").selectOption("code");
  await expect(page.getByTestId("github-access-Robin")).toContainText("Reads code, drafts issues and pull requests");
  await page.goto(`${base}/employees`);
  await expect(page.getByRole("img", { name: "GitHub: code and pull requests" })).toBeVisible();
  await page.goto(`${base}/kanban`);
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Update the readme");
  await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByText("Update the readme").click();
  await page.getByRole("button", { name: "Start work" }).click();
  await expect(page.getByTestId("run")).toContainText("Read README.md (27 characters)", { timeout: 30_000 });
  await page.getByRole("link", { name: "Review approval" }).click({ timeout: 20_000 });
  const card = page.getByTestId("approval-card");
  await expect(card).toContainText("1 lines added, 1 removed.");
  await expect(card.locator('[data-change="removed"]')).toHaveText("- # Old title");
  await expect(card.locator('[data-change="added"]')).toHaveText("+ # New title");
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(card.getByRole("alert")).toContainText("Not allowed yet");
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open on GitHub" })).toHaveCount(2);
  await page.goto(profile);

  // The project's model can be chosen, and models are marked free or paid.
  await page.goto(`${base}/model`);
  await expect(page.getByTestId("model-gemini-3.8-flash")).toContainText("Free");
  await expect(page.getByTestId("runs-today")).toHaveText("10 of 50 runs used today");
  await expect(page.getByTestId("model-gemini-4-neon")).toContainText("Paid");
  await page.getByRole("radio", { name: "Gemini 3.5 Flash-Lite" }).click();
  await expect(page.getByTestId("active-model")).toHaveText("Gemini 3.5 Flash-Lite");
  await page.reload();
  await expect(page.getByRole("radio", { name: "Gemini 3.5 Flash-Lite" })).toBeChecked();

  // Slack is connected through its sign-in window (pretended here); the employee drafts a message and it is posted only after approval.
  await enterSignInApps(page);
  // With the Google app entered, a visitor without a session is offered Google on the sign-in page, with no restart.
  const guest = await browser.newPage();
  await guest.goto(`${new URL(page.url()).origin}/login`);
  await expect(guest.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await guest.close();
  await page.goto(`${base}/tools`);
  await pretendSignIns(page);
  const slack = page.getByTestId("slack-tool");
  const slackWindow = page.getByRole("dialog", { name: "Slack settings" });
  await slack.getByRole("button", { name: "Connect Slack" }).click();
  await slackWindow.getByRole("button", { name: "Sign in with Slack" }).click();
  await expect(slackWindow).toContainText("Acme", { timeout: 15_000 });
  await expect(slackWindow).toContainText("Slack connected.");
  await expect(slackWindow.getByLabel("Bot User OAuth Token")).toHaveCount(0);
  await slackWindow.getByRole("checkbox", { name: "#general" }).check();
  await slackWindow.getByRole("checkbox", { name: "#leads" }).check();
  await slackWindow.getByRole("button", { name: "Save channels" }).click();
  await expect(page.getByTestId("slack-channel-leads")).toContainText("Private");
  await page.getByLabel("Slack access for Robin").selectOption("post");
  await expect(page.getByTestId("slack-access-Robin")).toContainText("Reads and drafts messages in #general, #leads");
  await page.reload();
  await expect(slack).toContainText("1 employee");
  await slack.getByRole("button", { name: "Slack settings" }).click();
  await expect(page.getByLabel("Slack access for Robin")).toHaveValue("post");
  await page.goto(`${base}/employees`);
  await expect(page.getByRole("img", { name: "Slack: read and draft messages" })).toBeVisible();
  await page.goto(`${base}/kanban`);
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Announce the launch");
  await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByText("Announce the launch").click();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Start work" }).click();
  await page.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  const message = page.getByTestId("approval-card");
  await expect(message).toContainText("Post a message in Slack #general");
  await message.getByLabel(/Message for #general/).fill("The beta is live. Thank you all! (edited)");
  await message.getByRole("button", { name: "Approve edited" }).click();
  await expect(message).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open in Slack" })).toBeVisible();
  await page.goto(`${base}/tools`);
  await slack.getByRole("button", { name: "Slack settings" }).click();
  await slackWindow.getByRole("button", { name: "Disconnect" }).click();
  await slackWindow.getByRole("button", { name: "Yes, disconnect" }).click();
  await expect(slack).toContainText("Not connected");

  // Linear is connected by pasting a personal API key; the employee drafts an issue and it is created only after approval.
  await page.goto(`${base}/tools`);
  const linear = page.getByTestId("linear-tool");
  const linearWindow = page.getByRole("dialog", { name: "Linear settings" });
  await linear.getByRole("button", { name: "Connect Linear" }).click();
  await linearWindow.getByText("Or paste a token instead").click();
  await linearWindow.getByLabel("Personal API key").fill("lin_api_" + "x".repeat(30));
  await linearWindow.getByRole("button", { name: "Connect Linear" }).click();
  await expect(linearWindow).toContainText("Acme");
  await expect(linearWindow.getByLabel("Personal API key")).toHaveCount(0);
  await linearWindow.getByRole("checkbox", { name: "ENG" }).check();
  await linearWindow.getByRole("button", { name: "Save teams" }).click();
  await expect(page.getByTestId("linear-team-ENG")).toContainText("Engineering");
  await page.getByLabel("Linear access for Robin").selectOption("write");
  await expect(page.getByTestId("linear-access-Robin")).toContainText("Reads open issues and drafts issues in ENG");
  await page.reload();
  await linear.getByRole("button", { name: "Linear settings" }).click();
  await expect(page.getByLabel("Linear access for Robin")).toHaveValue("write");
  await page.goto(`${base}/employees`);
  await expect(page.getByRole("img", { name: "Linear: read and draft issues" })).toBeVisible();
  await page.goto(`${base}/kanban`);
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Plan the sprint");
  await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByText("Plan the sprint").click();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Start work" }).click();
  await page.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  const issue = page.getByTestId("approval-card");
  await expect(issue).toContainText("Create a Linear issue in ENG: Plan the sprint");
  await issue.getByLabel(/Issue description/).fill("List the work for next week. (edited)");
  await issue.getByRole("button", { name: "Approve edited" }).click();
  await expect(issue).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open in Linear" })).toBeVisible();
  await page.goto(`${base}/tools`);
  await linear.getByRole("button", { name: "Linear settings" }).click();
  await linearWindow.getByRole("button", { name: "Disconnect" }).click();
  await linearWindow.getByRole("button", { name: "Yes, disconnect" }).click();
  await expect(linear).toContainText("Not connected");

  // GitLab is connected by pasting a token; the employee drafts an issue and it is created only after approval.
  await page.goto(`${base}/tools`);
  const gitlab = page.getByTestId("gitlab-tool");
  const gitlabWindow = page.getByRole("dialog", { name: "GitLab settings" });
  await gitlab.getByRole("button", { name: "Connect GitLab" }).click();
  await gitlabWindow.getByLabel("Access token").fill("glpat-" + "x".repeat(26));
  await gitlabWindow.getByRole("button", { name: "Connect GitLab" }).click();
  await expect(gitlabWindow).toContainText("@dana");
  await gitlabWindow.getByRole("checkbox", { name: "acme/web" }).check();
  await gitlabWindow.getByRole("button", { name: "Save projects" }).click();
  await expect(page.getByTestId("gitlab-project-acme/web")).toBeVisible();
  await page.getByLabel("GitLab access for Robin").selectOption("write");
  await expect(page.getByTestId("gitlab-access-Robin")).toContainText("Reads code and drafts issues in acme/web");
  await page.goto(`${base}/employees`);
  await expect(page.getByRole("img", { name: "GitLab: read and draft issues" })).toBeVisible();
  await page.goto(`${base}/kanban`);
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("File the build problem");
  await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByText("File the build problem").click();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Start work" }).click();
  await page.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  const ticket = page.getByTestId("approval-card");
  await expect(ticket).toContainText("Create a GitLab issue in acme/web: Slow build");
  await ticket.getByLabel(/Issue description/).fill("It takes ten minutes. (edited)");
  await ticket.getByRole("button", { name: "Approve edited" }).click();
  await expect(ticket).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open on GitLab" })).toBeVisible();
  await page.goto(`${base}/tools`);
  await gitlab.getByRole("button", { name: "GitLab settings" }).click();
  await gitlabWindow.getByRole("button", { name: "Disconnect" }).click();
  await gitlabWindow.getByRole("button", { name: "Yes, disconnect" }).click();
  await expect(gitlab).toContainText("Not connected");

  // Facebook and Instagram are connected by pasting a Page token; a drafted post is published only after approval.
  for (const social of [
    { id: "facebook", name: "Facebook", account: "Acme Shop", task: "Tell people the news", summary: "Post on the Facebook Page Acme Shop", field: /Post for the Facebook Page/, open: "Open on Facebook" },
    { id: "instagram", name: "Instagram", account: "@acme.shop", task: "Show the new mugs", summary: "Post a photo on Instagram as @acme.shop", field: /Caption for @acme.shop/, open: "Open on Instagram" },
  ]) {
    await page.goto(`${base}/tools`);
    const card = page.getByTestId(`${social.id}-tool`);
    const settings = page.getByRole("dialog", { name: `${social.name} settings` });
    await card.getByRole("button", { name: `Connect ${social.name}` }).click();
    await settings.getByLabel("Page access token").fill("EAA" + "x".repeat(40));
    await settings.getByRole("button", { name: `Connect ${social.name}` }).click();
    await expect(settings).toContainText(social.account);
    await settings.getByLabel(`${social.name} access for Robin`).selectOption("write");
    await expect(settings.getByTestId(`${social.id}-access-Robin`)).toContainText(`Reads and drafts posts for ${social.account}`);
    await page.goto(`${base}/employees`);
    await expect(page.getByRole("img", { name: `${social.name}: read and draft posts` })).toBeVisible();
    await page.goto(`${base}/kanban`);
    await page.getByRole("button", { name: "New task" }).click();
    await page.getByLabel("Title", { exact: true }).fill(social.task);
    await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
    await page.getByRole("button", { name: "Create task" }).click();
    await page.getByText(social.task).click();
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: "Start work" }).click();
    await page.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
    const request = page.getByTestId("approval-card");
    await expect(request).toContainText(social.summary);
    await request.getByLabel(social.field).fill("Edited before publishing.");
    await request.getByRole("button", { name: "Approve edited" }).click();
    await expect(request).toHaveCount(0);
    await expect(page.getByRole("link", { name: social.open })).toBeVisible();
    await page.goto(`${base}/tools`);
    await card.getByRole("button", { name: `${social.name} settings` }).click();
    await settings.getByRole("button", { name: "Disconnect" }).click();
    await settings.getByRole("button", { name: "Yes, disconnect" }).click();
    await expect(card).toContainText("Not connected");
  }

  // Integration Tools: Gmail, Calendar, Drive and Sheets are separate cards; nothing is connected yet, so there are no settings to open.
  await page.goto(`${base}/tools`);
  for (const [id, name] of [["gmail", "Gmail"], ["calendar", "Google Calendar"], ["drive", "Google Drive"], ["sheets", "Google Sheets"]] as const) {
    await expect(page.getByTestId(`hub-${id}`)).toContainText("Not connected");
    await expect(page.getByTestId(`hub-${id}`).getByRole("button", { name: `Connect ${name}` })).toBeVisible();
    await expect(page.getByRole("button", { name: `${name} settings` })).toHaveCount(0);
  }

  // Notion is connected by pasting an integration token; the employee drafts a page and it is created only after approval.
  await page.goto(`${base}/tools`);
  const notion = page.getByTestId("notion-tool");
  const notionWindow = page.getByRole("dialog", { name: "Notion settings" });
  await notion.getByRole("button", { name: "Connect Notion" }).click();
  await notionWindow.getByText("Or paste a token instead").click();
  await notionWindow.getByLabel("Integration token").fill("ntn_" + "x".repeat(30));
  await notionWindow.getByRole("button", { name: "Connect Notion" }).click();
  await expect(notionWindow).toContainText("Acme");
  await expect(notionWindow.getByLabel("Integration token")).toHaveCount(0);
  await notionWindow.getByRole("checkbox", { name: "Company handbook" }).check();
  await notionWindow.getByRole("button", { name: "Save pages" }).click();
  await expect(page.getByTestId("notion-item-Company handbook")).toContainText("Page");
  await page.getByLabel("Notion access for Robin").selectOption("write");
  await expect(page.getByTestId("notion-access-Robin")).toContainText("Reads and drafts new pages in Company handbook");
  await page.reload();
  await notion.getByRole("button", { name: "Notion settings" }).click();
  await expect(page.getByLabel("Notion access for Robin")).toHaveValue("write");
  await page.goto(`${base}/employees`);
  await expect(page.getByRole("img", { name: "Notion: read and draft pages" })).toBeVisible();
  await page.goto(`${base}/kanban`);
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Draft the onboarding guide");
  await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByText("Draft the onboarding guide").click();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Start work" }).click();
  await page.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  const draft = page.getByTestId("approval-card");
  await expect(draft).toContainText("Create a Notion page: Onboarding guide");
  await draft.getByLabel(/Page text/).fill("Welcome to the team. (edited)");
  await draft.getByRole("button", { name: "Approve edited" }).click();
  await expect(draft).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open in Notion" })).toBeVisible();
  await page.goto(`${base}/tools`);
  await notion.getByRole("button", { name: "Notion settings" }).click();
  await notionWindow.getByRole("button", { name: "Disconnect" }).click();
  await notionWindow.getByRole("button", { name: "Yes, disconnect" }).click();
  await expect(notion).toContainText("Not connected");

  // Each service is connected on its own through Google's sign-in (pretended here); its window then opens to give access.
  await page.goto(`${base}/tools`);
  await page.route("https://accounts.google.com/**", (route) => {
    const sent = new URL(route.request().url());
    const back = `${sent.searchParams.get("redirect_uri")}?code=good&state=${encodeURIComponent(sent.searchParams.get("state")!)}`;
    return route.fulfill({ status: 302, headers: { location: back } });
  });
  const gmailWindow = page.getByRole("dialog", { name: "Gmail settings" });
  await page.getByRole("button", { name: "Connect Gmail" }).click();
  await expect(gmailWindow).toContainText("ops@acme.test", { timeout: 15_000 });
  await expect(gmailWindow).toContainText("Connected. Now choose which employees may use it.");
  const robinMail = gmailWindow.getByTestId("hub-access-Robin");
  await expect(robinMail).toContainText("No access");
  await gmailWindow.getByLabel("Gmail access for Robin").selectOption("write");
  await expect(robinMail).toContainText("Reads and drafts emails");
  await robinMail.getByLabel("Emails Robin may read").fill("label:support newer_than:7d");
  await robinMail.getByRole("button", { name: "Save search" }).click();
  await expect(gmailWindow).toContainText("Saved.");
  // The card shows the connection; the settings icon opens the same window again, with what was saved.
  await page.reload();
  const gmailCard = page.getByTestId("hub-gmail");
  await expect(gmailCard).toContainText("Connected");
  await expect(gmailCard).toContainText("1 employee");
  await expect(page.getByTestId("hub-drive")).toContainText("Not connected");
  await gmailCard.getByRole("button", { name: "Gmail settings" }).click();
  await expect(gmailWindow.getByLabel("Emails Robin may read")).toHaveValue("label:support newer_than:7d");
  await gmailWindow.getByRole("button", { name: "Close" }).click();

  const calendarWindow = page.getByRole("dialog", { name: "Google Calendar settings" });
  await page.getByRole("button", { name: "Connect Google Calendar" }).click();
  await calendarWindow.getByLabel("Google Calendar access for Robin").selectOption("write", { timeout: 15_000 });
  await expect(calendarWindow.getByTestId("hub-access-Robin")).toContainText("Reads and drafts calendar events");
  await calendarWindow.getByRole("button", { name: "Close" }).click();

  const driveWindow = page.getByRole("dialog", { name: "Google Drive settings" });
  await page.getByRole("button", { name: "Connect Google Drive" }).click();
  await driveWindow.getByLabel("Google Drive access for Robin").selectOption("read", { timeout: 15_000 });
  await driveWindow.getByLabel("Folder Robin may read").fill("https://drive.google.com/drive/folders/FOLDER1AAAAAAAA?usp=sharing");
  await driveWindow.getByRole("button", { name: "Save folder" }).click();
  await expect(driveWindow.getByTestId("hub-access-Robin")).toContainText("Reads the folder Shared folder");
  await driveWindow.getByRole("button", { name: "Close" }).click();

  const sheetsWindow = page.getByRole("dialog", { name: "Google Sheets settings" });
  await page.getByRole("button", { name: "Connect Google Sheets" }).click();
  await sheetsWindow.getByLabel("Google Sheets access for Robin").selectOption("write", { timeout: 15_000 });
  await sheetsWindow.getByLabel("Spreadsheet Robin may use").fill("https://docs.google.com/spreadsheets/d/SHEET1AAAAAAAAAAAA/edit");
  await sheetsWindow.getByRole("button", { name: "Save spreadsheet" }).click();
  await expect(sheetsWindow.getByTestId("hub-access-Robin")).toContainText("Reads and drafts changes to the spreadsheet Stock list");
  await sheetsWindow.getByRole("button", { name: "Close" }).click();

  await page.goto(`${base}/employees`);
  await expect(page.getByRole("img", { name: "Sheets: one spreadsheet" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Gmail: read and draft emails" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Calendar: read and draft events" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Drive: read a folder" })).toBeVisible();

  // The team calendar: with Google Calendar connected, an admin may also make the event there (the pretend Google answers).
  await page.goto(`${base}/calendar`);
  const calendarToday = new Date();
  const localDay = `${calendarToday.getFullYear()}-${String(calendarToday.getMonth() + 1).padStart(2, "0")}-${String(calendarToday.getDate()).padStart(2, "0")}`;
  // What is only in Google Calendar is shown too, read only (the pretend Google lists one all-day event for today).
  await expect(page.getByTitle("In Google Calendar: Planning day")).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete event Planning day" })).toHaveCount(0);
  await page.getByRole("button", { name: "New Event", exact: true }).click();
  await page.getByRole("menuitem", { name: "Meeting" }).click();
  const newEvent = page.getByRole("dialog", { name: "New event" });
  await newEvent.getByLabel("Event title").fill("Launch day");
  await newEvent.getByLabel("Event day").fill(localDay);
  await newEvent.getByLabel("All day").uncheck();
  await newEvent.getByLabel("Starts").fill("14:00");
  await newEvent.getByLabel("Ends").fill("15:30");
  await newEvent.getByLabel("Place").fill("Room 2");
  await newEvent.getByLabel("Notes").fill("Bring the plan");
  await newEvent.getByLabel("Also add to Google Calendar").check();
  await newEvent.getByRole("button", { name: "Add event" }).click();
  await expect(page.getByText("Event added, and made in Google Calendar")).toBeVisible();
  await expect(page.getByLabel("Also in Google Calendar")).toBeVisible();
  // It shows its time, opens with its details, and can be changed (the change goes to Google too).
  await expect(page.getByRole("button", { name: /Launch day/ })).toContainText("14:00");
  await page.getByRole("button", { name: /Launch day/ }).click();
  const editEvent = page.getByRole("dialog", { name: "Edit event" });
  await expect(editEvent.getByLabel("Place")).toHaveValue("Room 2");
  await expect(editEvent.getByLabel("Category")).toHaveValue("meeting");
  await editEvent.getByLabel("Event title").fill("Launch day moved");
  await editEvent.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Event saved")).toBeVisible();
  await page.getByRole("button", { name: /Launch day moved/ }).click();
  await page.getByRole("dialog", { name: "Edit event" }).getByRole("button", { name: "Delete event" }).click();
  await expect(page.getByText("Event deleted")).toBeVisible();
  await expect(page.getByLabel("Also in Google Calendar")).toHaveCount(0);

  // The employee drafts an email and it is sent only after approval.
  await page.goto(`${base}/kanban`);
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Answer the client");
  await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByText("Answer the client").click();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Start work" }).click();
  await page.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  const email = page.getByTestId("approval-card");
  await expect(email).toContainText("Send an email to sam@client.test: Your refund");
  // Mistakes are explained on the card, and nothing can be approved until they are fixed.
  const to = email.getByLabel(/^To \(/);
  const approve = email.getByRole("button", { name: /^Approve/ });
  await to.fill("sam@client");
  await expect(email).toContainText("no valid domain");
  await expect(approve).toBeDisabled();
  await to.fill("sam@client.test lee@client.test");
  await expect(email).toContainText("Put a comma between the addresses: sam@client.test, lee@client.test");
  await to.fill("");
  await expect(email).toContainText("Add at least one email address");
  await to.fill("sam@client.test");
  await email.getByLabel(/^Cc \(/).fill("not-an-address");
  await expect(email).toContainText("needs an @");
  await expect(approve).toBeDisabled();
  await email.getByLabel(/^Cc \(/).fill("");
  await expect(approve).toBeEnabled();
  await email.getByLabel(/Email text/).fill("It is on its way. (edited)");
  await email.getByRole("button", { name: "Approve edited" }).click();
  await expect(email).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open in Gmail" })).toBeVisible();
  // A drafted event waits for approval, can be edited, and is added only then.
  await page.goto(`${base}/kanban`);
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Book a meeting");
  await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByText("Book a meeting").click();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Start work" }).click();
  await page.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  const event = page.getByTestId("approval-card");
  await expect(event).toContainText("Add a calendar event: Budget talk");
  await event.getByLabel("Place (optional)").fill("Room 5");
  await event.getByRole("button", { name: "Approve edited" }).click();
  await expect(event).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open in Calendar" })).toBeVisible();
  // The approved event is on the team calendar too: it shows its time under the title, says which AI employee made it and for which task, and can be opened.
  await page.goto(`${base}/calendar`);
  const budget = page.getByRole("button", { name: /Budget talk/ });
  await expect(budget).toContainText("–");
  await expect(budget.getByLabel("Added by Robin")).toBeVisible();
  await budget.click();
  const budgetWindow = page.getByRole("dialog", { name: "Edit event" });
  await expect(budgetWindow.getByTestId("event-added-by")).toContainText("Robin");
  await expect(budgetWindow.getByTestId("event-added-by")).toContainText("Book a meeting");
  await expect(budgetWindow.getByLabel("Place")).toHaveValue("Room 5");
  await budgetWindow.getByRole("button", { name: "Cancel" }).click();
  // A drafted spreadsheet change is shown as cells, can be edited, and is written only after approval.
  await page.goto(`${base}/kanban`);
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Add the new stock");
  await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByText("Add the new stock").click();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Start work" }).click();
  await page.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  const rows = page.getByTestId("approval-card");
  await expect(rows).toContainText('Add 1 row to "Stock list" (Items)');
  await rows.getByLabel("Row New 1, column B").fill("10");
  await rows.getByRole("button", { name: "Approve edited" }).click();
  await expect(rows).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open in Sheets" })).toBeVisible();
  // The employee reads a file from the chosen folder.
  await page.goto(`${base}/kanban`);
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Check the shared folder");
  await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByText("Check the shared folder").click();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Start work" }).click();
  await expect(page.getByTestId("run")).toContainText("Read drive:Refund policy", { timeout: 40_000 });
  await expect(page.getByTestId("run")).toContainText("The policy says refunds take 5 days.", { timeout: 40_000 });
  // Each service is disconnected from its own window, after a confirmation.
  await page.goto(`${base}/tools`);
  for (const [id, name] of [["gmail", "Gmail"], ["calendar", "Google Calendar"], ["drive", "Google Drive"], ["sheets", "Google Sheets"]] as const) {
    await page.getByRole("button", { name: `${name} settings` }).click();
    const settings = page.getByRole("dialog", { name: `${name} settings` });
    await settings.getByRole("button", { name: "Disconnect" }).click();
    await settings.getByRole("button", { name: "Yes, disconnect" }).click();
    await expect(page.getByTestId(`hub-${id}`)).toContainText("Not connected");
  }

  // Feedback is written down, kept, and turned into a task.
  await page.goto(`${base}/feedback`);
  await page.getByRole("button", { name: "Add feedback" }).click();
  const feedbackForm = page.getByRole("form", { name: "New feedback" });
  await feedbackForm.getByLabel("Who said it").fill("Sam");
  await feedbackForm.getByLabel("What they said").fill("The export takes too long");
  await feedbackForm.getByRole("button", { name: "Save feedback" }).click();
  await page.reload();
  await expect(page.getByRole("option", { name: /The export takes too long/ })).toBeVisible();
  await page.getByRole("button", { name: "Convert to task" }).click();
  await expect(page.getByText(/Converted to/)).toBeVisible();
  await page.goto(`${base}/kanban`);
  await expect(page.getByText("The export takes too long").first()).toBeVisible();

  // An event on the team calendar stays after a reload and can be deleted.
  await page.goto(`${base}/calendar`);
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  await page.getByRole("button", { name: "New Event", exact: true }).click();
  await page.getByRole("menuitem", { name: "Event", exact: true }).click();
  const betaForm = page.getByRole("dialog", { name: "New event" });
  await betaForm.getByLabel("Event title").fill("Beta release");
  await betaForm.getByLabel("Event day").fill(today);
  await betaForm.getByRole("button", { name: "Add event" }).click();
  await expect(page.getByRole("button", { name: /Beta release/ })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /Beta release/ }).click();
  await page.getByRole("dialog", { name: "Edit event" }).getByRole("button", { name: "Delete event" }).click();
  await expect(page.getByRole("button", { name: /Beta release/ })).toHaveCount(0);
  // The other views show it too, and the page filters by category.
  await page.getByRole("tab", { name: "Agenda" }).click();
  await expect(page.getByLabel("Agenda")).toBeVisible();
  await page.getByRole("tab", { name: "Week" }).click();
  await expect(page.getByRole("grid", { name: "Week view" })).toBeVisible();
  await page.getByRole("tab", { name: "Month" }).click();
  await page.getByRole("button", { name: "Deadline", exact: true }).click();
  await expect(page.getByTitle("In Google Calendar: Planning day")).toHaveCount(0);
  await page.getByRole("button", { name: "All", exact: true }).click();

  // Reports: today's report is counted from the tasks made so far, and can be read, listed and copied.
  await page.goto(`${base}/reports`);
  await expect(page.getByText("No daily report yet")).toBeVisible();
  await page.getByRole("button", { name: "Make today's report" }).click();
  const dailyReport = page.getByTestId("report");
  await expect(dailyReport).toContainText("Daily report");
  await expect(dailyReport).toContainText("The period is not over");
  await expect(dailyReport).toContainText(/\d+ tasks? finished · \d+ tasks? added/);
  await expect(dailyReport.getByText("Where all tasks are now")).toBeVisible();
  await page.getByRole("tab", { name: "Weekly" }).click();
  await page.getByRole("button", { name: "Make this week's report" }).click();
  await expect(page.getByTestId("report")).toContainText("Weekly report");
  await page.reload();
  // After a reload the saved daily report is still there.
  await expect(page.getByTestId("report")).toContainText("Daily report");
  await expect(page.getByRole("button", { name: /So far/ })).toHaveCount(1);

  // A sprint is made; a task gets labels, the sprint and a file, and the board filters by them.
  await page.goto(`${base}/kanban`);
  await page.getByRole("button", { name: "Sprints", exact: true }).click();
  const sprintsWindow = page.getByRole("dialog", { name: "Sprints" });
  await sprintsWindow.getByLabel("Sprint name").fill("Launch sprint");
  await sprintsWindow.getByLabel("First day").fill(today);
  await sprintsWindow.getByLabel("Last day").fill(today);
  await sprintsWindow.getByRole("button", { name: "Add sprint" }).click();
  await expect(sprintsWindow.getByRole("button", { name: "Delete sprint Launch sprint" })).toBeVisible();
  await sprintsWindow.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Prepare the launch notes");
  await page.getByLabel("Labels").fill("writing, urgent");
  await page.getByLabel("Sprint", { exact: true }).selectOption({ label: "Launch sprint" });
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByLabel("Filter by label").selectOption("writing");
  await expect(page.getByText("The export takes too long")).toHaveCount(0);
  await page.getByText("Prepare the launch notes").click();
  const files = page.getByTestId("attachments");
  await files.getByLabel("Add file").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Ship on Friday.") });
  await expect(files.getByRole("link", { name: "notes.txt" })).toBeVisible();
  await expect(files).toContainText("the employee can read it");
  const download = page.waitForEvent("download");
  await files.getByRole("link", { name: "notes.txt" }).click();
  expect((await download).suggestedFilename()).toBe("notes.txt");
  await files.getByRole("button", { name: "Remove notes.txt" }).click();
  await expect(files.getByRole("link", { name: "notes.txt" })).toHaveCount(0);
  await page.getByRole("button", { name: "Close task" }).click();

  // A second project whose name gives the same key still gets created, with its own empty team.
  await page.goto(`${base}/team`);
  const trigger = page.getByRole("button", { name: /^Switch project/ });
  const dialog = page.getByRole("dialog", { name: "Switch project" });
  await trigger.click();
  // Nothing on the page may paint over the dialog, such as the avatars on the team page.
  const covered = await dialog.evaluate((el) => {
    const box = el.getBoundingClientRect();
    let hits = 0;
    for (let x = box.left + 20; x < box.right - 20; x += 20) {
      for (let y = box.top + 20; y < box.bottom - 20; y += 20) if (!el.contains(document.elementFromPoint(x, y))) hits++;
    }
    return hits;
  });
  expect(covered).toBe(0);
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

  // A task is written from a chat message and lands on the board.
  await page.goto(`${base}/team`);
  await page.getByRole("button", { name: "Chat with Robin" }).click();
  const chatPanel = page.getByRole("complementary", { name: "Conversation" });
  await chatPanel.getByLabel("Message", { exact: true }).fill("Write the release notes");
  await chatPanel.getByRole("button", { name: "Send", exact: true }).click();
  await chatPanel.getByRole("button", { name: "Create task" }).first().click({ timeout: 20_000 });
  const taskForm = page.getByRole("dialog", { name: "Create a task" });
  await expect(taskForm.getByLabel("Title", { exact: true })).toHaveValue("Write the release notes");
  await taskForm.getByLabel("Title", { exact: true }).fill("Follow up from chat");
  await taskForm.getByRole("button", { name: "Create task" }).click();
  await expect(chatPanel.getByRole("status")).toContainText("Task created");
  await expect(chatPanel.getByRole("status")).toBeInViewport();
  await chatPanel.getByRole("status").getByRole("link").click();
  await expect(page).toHaveURL(/kanban\?task=/);
  await expect(page.getByLabel("Task title")).toHaveValue("Follow up from chat");

  // The kill switch is saved for the project and refuses new work until it is turned off.
  await page.goto(`${base}/team`);
  await page.locator(".account-btn").click();
  await page.getByRole("menuitem", { name: "Stop all employees" }).click();
  const stopped = page.getByRole("alert").filter({ hasText: "All AI employees are stopped" });
  await expect(stopped).toBeVisible();
  await page.reload();
  await expect(stopped).toBeVisible();
  await page.getByRole("button", { name: "Chat with Robin" }).click();
  await chatPanel.getByLabel("Message", { exact: true }).fill("Are you there?");
  await chatPanel.getByRole("button", { name: "Send", exact: true }).click();
  await expect(chatPanel.getByRole("alert")).toContainText("kill switch");
  await stopped.getByRole("button", { name: "Turn off" }).click();
  await expect(stopped).toHaveCount(0);

  // Above "Suggest only", subtasks are saved without asking.
  await page.goto(`${profile.split("?")[0]}?tab=settings`);
  await page.getByRole("radio", { name: /Ask before external actions/ }).click();
  await expect(page.getByText("Autonomy updated")).toBeVisible();
  await page.goto(`${base}/kanban`);
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Split the launch again");
  await page.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByText("Split the launch again").click();
  await page.getByRole("button", { name: "Start work" }).click();
  await expect(page.getByTestId("subtasks")).toContainText("Draft the announcement", { timeout: 30_000 });
  await page.goto(`${base}/approvals`);
  await expect(page.getByText("saved without asking")).toBeVisible();

  // Each person chooses whether to be emailed about waiting requests.
  const emails = page.getByRole("checkbox", { name: /Email me when a request is waiting/ });
  await expect(emails).toBeChecked();
  await emails.click();
  await expect(page.getByText("Emails turned off")).toBeVisible();
  await page.reload();
  await expect(emails).not.toBeChecked();
  // A task that repeats: add it, see when it runs next, pause it, delete it.
  await page.goto(`${base}/recurring`);
  await expect(page.getByText("No recurring tasks yet")).toBeVisible();
  await page.getByRole("button", { name: "New recurring task" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Friday summary");
  // Typing key by key in the text box must stay there (the dialog once moved the cursor back to Title on every key).
  await page.getByLabel("What to do").pressSequentially("Summarize the week");
  await expect(page.getByLabel("What to do")).toHaveValue("Summarize the week");
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Friday summary");
  await page.getByLabel("Assigned to").selectOption({ label: "Robin" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const rule = page.getByTestId("recurring-row").filter({ hasText: "Friday summary" });
  await expect(rule).toContainText("Every Monday at 09:00");
  await expect(rule).toContainText("Next:");
  await page.reload();
  await page.getByRole("switch", { name: "Friday summary is on" }).click();
  await expect(rule).toContainText("Paused");
  await page.getByRole("button", { name: "Delete Friday summary" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("No recurring tasks yet")).toBeVisible();
  // Firing is one step on the server: it saves, and the employee stays fired after a reload.
  await page.goto(profile.split("?")[0]!);
  await page.getByRole("button", { name: "Fire" }).click();
  const fire = page.getByRole("dialog", { name: "Fire Robin?" });
  await expect(fire.getByLabel(/Reassign \d+ open tasks? to/)).toBeVisible();
  await fire.getByRole("button", { name: "Fire Robin" }).click();
  await expect(page.getByText("Robin was fired")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("employee-status-line")).toContainText("Fired");
});
