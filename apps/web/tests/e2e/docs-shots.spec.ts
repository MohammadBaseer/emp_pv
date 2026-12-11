// Takes the pictures for the manual (docs/manual). It walks through every screen with fake people and a fake AI model, so no
// real name or data is ever pictured. Run it only when making the manual:
//   DOCS_SHOTS=1 PORT=3200 pnpm --filter @uswah/web exec playwright test docs-shots
import { randomBytes } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { shot } from "./shots";
import { codeFor } from "./totp";

test.skip(!process.env.DOCS_SHOTS, "Only when the manual's pictures are made: DOCS_SHOTS=1");

/** A one-page PDF holding `text`. */
function tinyPdf(text: string): Buffer {
  const content = `BT /F1 12 Tf 20 100 Td (${text}) Tj ET`;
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

const bounce = (to: string) => ({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(to)})</script>` });

async function newTask(page: Page, title: string, assignee?: string, description?: string) {
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title", { exact: true }).fill(title);
  if (assignee) await page.getByLabel("Assignee", { exact: true }).selectOption({ label: assignee });
  if (description) await page.getByLabel("Description", { exact: true }).fill(description);
  await page.getByRole("button", { name: "Create task" }).click();
}

/** A person with no account yet opens the link, and joins. */
async function join(browser: Browser, url: string, name: string, picture?: string) {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, storageState: { cookies: [], origins: [] }, viewport: { width: 1440, height: 900 } });
  const person = await context.newPage();
  await person.goto(url);
  const password = randomBytes(12).toString("hex");
  await person.getByLabel("Your name").fill(name);
  await person.getByLabel("Choose a password").fill(password);
  await person.getByLabel("Repeat password").fill(password);
  if (picture) await shot(person, picture);
  await person.getByRole("button", { name: "Create account and join" }).click();
  await expect(person).toHaveURL(/\/(start|p\/)/);
  return person;
}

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

// The services' own sign-in pages are pretended: the browser is sent straight back with a code.
async function pretendSignIns(page: Page) {
  for (const pattern of ["https://slack.com/oauth/**", "https://linear.app/oauth/**", "https://api.notion.com/v1/oauth/authorize**"]) {
    await page.route(pattern, (route) => {
      const sent = new URL(route.request().url());
      const back = `${sent.searchParams.get("redirect_uri")}?code=good&state=${encodeURIComponent(sent.searchParams.get("state")!)}`;
      return route.fulfill({ status: 302, headers: { location: back } });
    });
  }
}

test("pictures for the manual", async ({ page, browser }) => {
  test.setTimeout(1_500_000);
  const origin = test.info().project.use.baseURL!;

  // ---------- Signing in, before there is an account ----------
  const visitor = await (await browser.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] }, viewport: { width: 1440, height: 900 } })).newPage();
  await visitor.goto("/login");
  await shot(visitor, "login");
  await visitor.goto("/signup");
  await shot(visitor, "signup");
  await visitor.goto("/invite/not-a-real-token");
  await shot(visitor, "invite-invalid");
  await visitor.goto("/forgot-password");
  await visitor.getByLabel("Email").fill("reset@example.test");
  await shot(visitor, "forgot-password");
  await visitor.getByRole("button", { name: "Send the link" }).click();
  await expect(visitor.getByRole("status")).toContainText("on its way");
  await shot(visitor, "forgot-password-sent");
  const api = process.env.API_URL ?? "http://localhost:4100";
  let link = "";
  await expect.poll(async () => {
    const mails: { to: string; text: string }[] = await (await visitor.request.get(`${api}/test/mail`)).json();
    link = mails.map((m) => (m.to === "reset@example.test" ? m.text.match(/\/reset-password\?token=\S+/)?.[0] : undefined)).filter(Boolean).at(-1) ?? "";
    return link;
  }).not.toBe("");
  await visitor.goto(link);
  await visitor.getByLabel("New password").fill("a-long-new-password");
  await visitor.getByLabel("Repeat the password").fill("a-long-new-password");
  await shot(visitor, "reset-password");

  // ---------- Two-factor sign-in, on its own account because it signs in and out ----------
  const tess = await (await browser.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] }, viewport: { width: 1440, height: 900 } })).newPage();
  const tessSignIn = async () => {
    await tess.goto("/login");
    await tess.getByLabel("Email").fill("twofactor@example.test");
    await tess.getByLabel("Password").fill("tess-test-password-1");
    await tess.getByRole("button", { name: "Sign in", exact: true }).click();
  };
  await tessSignIn();
  await expect(tess).not.toHaveURL(/login/);
  await tess.goto("/account/security");
  await tess.getByLabel("Your password").fill("tess-test-password-1");
  await shot(tess, "security-off");
  await tess.getByRole("button", { name: "Set up two-factor sign-in" }).click();
  await expect(tess.getByAltText("Setup picture for the authenticator app")).toBeVisible();
  const key = (await tess.locator("code").innerText()).trim();
  await tess.getByLabel(/Enter the 6-digit code/).fill("123456");
  await shot(tess, "security-setup");
  await tess.getByLabel(/Enter the 6-digit code/).fill(codeFor(key));
  await tess.getByRole("button", { name: "Turn it on" }).click();
  await expect(tess.getByRole("status")).toContainText("Two-factor sign-in is on");
  await shot(tess, "security-codes");
  await tess.getByRole("button", { name: "I saved them" }).click();
  await shot(tess, "security-on");
  await tess.context().clearCookies();
  await tessSignIn();
  await expect(tess.getByRole("heading", { name: "Second step" })).toBeVisible();
  await tess.getByLabel("Code").fill("123456");
  await shot(tess, "login-second-step");
  await tess.close();

  // ---------- A platform admin creates an organization for a customer ----------
  await page.goto("/admin?tab=customers");
  await shot(page, "admin-customers-empty");
  await page.getByLabel("Organization name").fill("Northwind Studio");
  await page.getByLabel("Owner's email").fill("layla@northwind.example.test");
  await shot(page, "admin-customers-form");
  await page.getByRole("button", { name: "Create organization and invite owner" }).click();
  const ownerLink = await page.getByLabel("Owner invitation link").inputValue();
  await shot(page, "admin-customers-created");

  // ---------- The owner joins and creates the first project ----------
  const owner = await join(browser, ownerLink, "Layla Ahmadi", "invite-accept");
  await shot(owner, "start-workspace");
  await owner.getByLabel("Project name").fill("Customer Portal");
  await owner.getByRole("button", { name: "Create workspace" }).click();
  await expect(owner).toHaveURL(/\/p\/[0-9a-f-]{36}\/team$/);
  const base = owner.url().replace(/\/team$/, "");
  await shot(owner, "team-empty");

  // ---------- Hiring the first AI employee, step by step ----------
  await owner.goto(`${base}/employees/new`);
  const next = owner.getByRole("button", { name: /Next|Continue/ });
  await shot(owner, "wizard-1-role");
  await owner.getByRole("radio", { name: /Fullstack Engineer/ }).click();
  await next.click();
  await owner.getByLabel(/name/i).first().fill("Robin");
  await shot(owner, "wizard-2-identity");
  await next.click();
  await shot(owner, "wizard-3-job-description");
  await next.click();
  await shot(owner, "wizard-4-team-tools");
  await next.click();
  await owner.getByRole("radio", { name: /Suggest only/ }).check();
  await shot(owner, "wizard-5-autonomy");
  await next.click();
  await shot(owner, "wizard-6-review");
  await owner.getByRole("button", { name: /hire/i }).last().click();
  await expect(owner).toHaveURL(/\/employees\/[0-9a-f-]{36}/);
  const profile = owner.url().split("?")[0];
  await shot(owner, "employee-profile");

  // The job description: written in the wizard, changed as Markdown, approved by a person.
  await owner.goto(`${profile}?tab=job`);
  await shot(owner, "employee-job-description");
  await owner.getByRole("button", { name: "Edit", exact: true }).click();
  await owner.getByRole("button", { name: "Markdown", exact: true }).click();
  await owner.getByLabel("Job description markdown").fill("# Fullstack Engineer\n\n## Mission\n\nShip the customer portal UI and API.\n\n## Responsibilities\n\n- Turn tickets into small, reviewed pull requests.\n- Write tests for every bug you fix.");
  await shot(owner, "jd-editor");
  await owner.getByRole("button", { name: "Save draft" }).click();
  await owner.getByRole("button", { name: "Submit for approval" }).click();
  await shot(owner, "jd-submitted");
  await owner.getByRole("button", { name: "Approve" }).click();
  await expect(owner.getByTestId("jd-status")).toContainText("v2 · Approved");
  await owner.goto(`${base}/job-descriptions`);
  await shot(owner, "job-descriptions");

  // A second teammate, so that lists and the team page have more than one person.
  await owner.goto(`${base}/employees/new`);
  await owner.getByRole("radio", { name: /Customer Support Agent/ }).click();
  await next.click();
  await owner.getByLabel(/name/i).first().fill("Maya");
  for (let i = 0; i < 3; i++) await next.click();
  await owner.getByRole("radio", { name: /Suggest only/ }).check();
  await next.click();
  await owner.getByRole("button", { name: /hire/i }).last().click();
  await expect(owner).toHaveURL(/\/employees\/[0-9a-f-]{36}/);

  // ---------- The employee page: memory, settings, chats, computer ----------
  await owner.goto(profile);
  await owner.getByRole("tab", { name: "Long-term memory" }).click();
  for (const note of ["Always write in short, simple sentences", "Our customers are small shops", "Sign off with the team name"]) {
    await owner.getByRole("button", { name: "Add memory" }).click();
    await owner.getByLabel("New memory").fill(note);
    await owner.getByRole("button", { name: "Save memory" }).click();
    await expect(owner.getByTestId("memory-list")).toContainText(note);
  }
  await owner.getByRole("button", { name: "Pin" }).first().click();
  await shot(owner, "employee-memory");
  await owner.getByRole("button", { name: "Add memory" }).click();
  await shot(owner, "employee-memory-add");
  await owner.getByRole("button", { name: "Cancel" }).first().click();
  await owner.goto(`${profile}?tab=settings`);
  await shot(owner, "employee-settings");
  await owner.goto(`${profile}?tab=chats`);
  await shot(owner, "employee-chat-history");
  await owner.goto(`${profile}?tab=computer`);
  await shot(owner, "employee-computer");
  await owner.goto(`${base}/employees`);
  await shot(owner, "employees-list");
  await owner.goto(`${base}/team`);
  await shot(owner, "team");

  // ---------- The board and the first run ----------
  await owner.goto(`${base}/kanban`);
  await owner.getByRole("button", { name: "New task" }).click();
  await owner.getByLabel("Title", { exact: true }).fill("Ship the beta");
  await owner.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await shot(owner, "task-form");
  await owner.getByRole("button", { name: "Create task" }).click();
  await newTask(owner, "Write the welcome emails", "Maya");
  await newTask(owner, "Plan the launch event");
  await shot(owner, "kanban-board");
  await owner.getByTestId("task-1").click();
  await shot(owner, "task-drawer");
  await owner.waitForTimeout(1500);
  await owner.getByLabel("Add a comment").fill("Please keep it short.");
  await owner.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(owner.getByRole("dialog")).toContainText("Please keep it short.");
  await owner.waitForTimeout(1500);
  await owner.getByRole("button", { name: /Start work/ }).click();
  await expect(owner.getByTestId("run")).toBeVisible();
  await shot(owner, "run-working");
  await expect(owner.getByTestId("run").first()).toContainText("Here is the finished release plan.", { timeout: 40_000 });
  await shot(owner, "run-result");
  await owner.getByRole("button", { name: "Accept" }).click();
  await expect(owner.getByTestId("column-done")).toContainText("Ship the beta");
  await owner.keyboard.press("Escape");
  await shot(owner, "kanban-board-done");
  await shot(owner, "kanban-progress", { clip: { x: 200, y: 150, width: 1240, height: 200 } });

  // ---------- Approvals: subtasks and a note, each edited before it is approved ----------
  await newTask(owner, "Split the launch", "Robin");
  await owner.getByTestId("task-4").click();
  await owner.waitForTimeout(1500);
  await owner.getByRole("button", { name: "Start work" }).click();
  await owner.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  await expect(owner.getByTestId("approval-card")).toContainText("Add 1 subtask");
  await shot(owner, "approval-subtasks");
  await owner.getByLabel(/Subtasks to add/).fill("Draft the announcement\nTell the team");
  await owner.getByRole("button", { name: "Approve edited" }).click();
  await expect(owner.getByTestId("approval-card")).toHaveCount(0);
  await owner.goto(`${base}/kanban`);
  await owner.getByTestId("task-4").click();
  await shot(owner, "task-subtasks");
  await owner.keyboard.press("Escape");
  await newTask(owner, "Learn our style", "Robin");
  await owner.getByText("Learn our style").click();
  await owner.waitForTimeout(1500);
  await owner.getByRole("button", { name: "Start work" }).click();
  await owner.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  await expect(owner.getByTestId("approval-card")).toContainText("Remember 1 note");
  await shot(owner, "approval-memory");
  await owner.getByLabel(/Notes Robin will get/).fill("The team likes very short answers");
  await owner.getByRole("button", { name: "Approve edited" }).click();
  await expect(owner.getByTestId("approval-card")).toHaveCount(0);

  // ---------- Knowledge: documents, a file, a PDF, a web page, and the search box ----------
  await owner.goto(`${base}/knowledge`);
  await shot(owner, "knowledge-empty");
  for (const [title, text] of [
    ["Style guide", "We write in British English. Use short sentences and avoid jargon."],
    ["Refund policy", "Customers who are unhappy can ask for a refund within thirty days of the purchase date. Refunds take five working days."],
    ["Office rules", "The Berlin office is closed on public holidays. Visitors must sign in at the front desk."],
  ]) {
    await owner.getByRole("button", { name: "New document" }).click();
    await owner.getByLabel("Title", { exact: true }).fill(title);
    await owner.getByLabel("Text", { exact: true }).fill(text);
    if (title === "Style guide") await shot(owner, "knowledge-new");
    await owner.getByRole("button", { name: "Save" }).click();
    await expect(owner.getByTestId("document-row").filter({ hasText: title })).toBeVisible();
  }
  await shot(owner, "knowledge-list");
  await owner.getByRole("button", { name: "Add a web page" }).click();
  await owner.getByLabel("Web address").fill("https://example.com/handbook");
  await shot(owner, "knowledge-web-page");
  await owner.getByLabel("Web address").press("Enter");
  await expect(owner.getByLabel("Title", { exact: true })).toHaveValue("Company handbook");
  await shot(owner, "knowledge-web-page-result");
  await owner.getByRole("button", { name: "Cancel" }).click();
  await owner.getByLabel("Text or PDF file").setInputFiles({ name: "Price list.pdf", mimeType: "application/pdf", buffer: tinyPdf("Standard plan 20 dollars a month") });
  await expect(owner.getByLabel("Title", { exact: true })).toHaveValue("Price list");
  await shot(owner, "knowledge-pdf");
  await owner.getByRole("button", { name: "Cancel" }).click();
  await owner.getByLabel("Search documents").fill("refunds");
  await expect(owner.getByTestId("search-hit")).toHaveCount(1);
  await shot(owner, "knowledge-search");

  // ---------- The AI model page ----------
  await owner.goto(`${base}/model`);
  await expect(owner.getByTestId("runs-today")).toBeVisible();
  await shot(owner, "model");

  // ---------- A private chat, and a task made from a chat message ----------
  await owner.goto(`${base}/team`);
  await owner.getByRole("button", { name: "Chat with Robin" }).click();
  const panel = owner.getByRole("complementary", { name: "Conversation" });
  await panel.getByLabel("Message", { exact: true }).fill("What is our refund policy?");
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await expect(owner.getByTestId("transcript")).toContainText("Here is the finished release plan.", { timeout: 30_000 });
  await shot(owner, "chat");
  await panel.getByRole("button", { name: "Create task" }).first().click();
  await expect(owner.getByRole("dialog", { name: "Create a task" })).toBeVisible();
  await shot(owner, "chat-create-task");
  await owner.getByRole("dialog", { name: "Create a task" }).getByRole("button", { name: "Cancel" }).click();
  await panel.getByRole("button", { name: "Close panel" }).click();

  // ---------- The kill switch ----------
  await owner.locator(".account-btn").click();
  await shot(owner, "account-menu");
  await owner.getByRole("menuitem", { name: "Stop all employees" }).click();
  const stopped = owner.getByRole("alert").filter({ hasText: "All AI employees are stopped" });
  await expect(stopped).toBeVisible();
  await shot(owner, "kill-switch");
  await stopped.getByRole("button", { name: "Turn off" }).click();
  await expect(stopped).toHaveCount(0);

  // ---------- GitHub: set up, connect, choose repositories, give access ----------
  await owner.route("https://github.com/settings/apps/new**", (route) => {
    const state = new URL(route.request().url()).searchParams.get("state")!;
    return route.fulfill(bounce(`${new URL(base).origin}/api/v1/github/app-created?code=c&state=${encodeURIComponent(state)}`));
  });
  await owner.route("https://github.com/login/oauth/authorize**", (route) => {
    const asked = new URL(route.request().url()).searchParams;
    return route.fulfill(bounce(`${asked.get("redirect_uri")}?code=c&state=${encodeURIComponent(asked.get("state")!)}`));
  });
  await owner.goto(`${base}/tools`);
  await shot(owner, "tools-page");
  // Only a platform admin may create the app; the owner connects it. The admin does the first step in the other window.
  const adminTools = await page.context().newPage();
  await adminTools.route("https://github.com/settings/apps/new**", (route) => {
    const state = new URL(route.request().url()).searchParams.get("state")!;
    return route.fulfill(bounce(`${new URL(origin).origin}/api/v1/github/app-created?code=c&state=${encodeURIComponent(state)}`));
  });
  // The platform admin is not in Northwind: setting up the app is done from their own workspace.
  await adminTools.goto("/start");
  await adminTools.getByLabel("Organization name").fill("Platform Team");
  await adminTools.getByLabel("Project name").fill("Platform Demo");
  await adminTools.getByRole("button", { name: "Create workspace" }).click();
  await expect(adminTools).toHaveURL(/\/p\/[^/]+/);
  await adminTools.goto(`${adminTools.url().match(/^.*?\/p\/[^/?]+/)![0]}/tools`);
  await shot(adminTools, "tools-github-setup");
  await adminTools.getByRole("button", { name: "Set up GitHub" }).click();
  await expect(adminTools.getByTestId("github-tool")).toContainText("GitHub is set up");
  await shot(adminTools, "tools-github-app-ready");
  await adminTools.close();
  await owner.goto(`${base}/tools`);
  await owner.getByRole("button", { name: "Connect GitHub" }).click();
  await expect(owner.getByTestId("github-tool")).toContainText("GitHub authorized");
  await shot(owner, "tools-github-repositories");
  await owner.getByRole("checkbox", { name: "acme/web" }).check();
  await owner.getByLabel("Branch for acme/web").selectOption("develop");
  await owner.getByRole("button", { name: "Save selection" }).click();
  await expect(owner.getByTestId("github-repo-acme/web")).toContainText("Private");
  await owner.getByLabel("Branch for acme/web").selectOption("main");
  await expect(owner.getByText("Branch saved")).toBeVisible();
  await owner.getByRole("button", { name: "Check connection" }).click();
  await expect(owner.getByRole("status").filter({ hasText: "allows every" })).toBeVisible();
  await owner.getByLabel("GitHub access for Robin").selectOption("write");
  await expect(owner.getByTestId("github-access-Robin")).toContainText("Reads and drafts issues in acme/web");
  await shot(owner, "tools-github-connected");
  await owner.goto(`${profile}?tab=tools`);
  await shot(owner, "employee-tools");
  const web = owner.getByRole("switch", { name: "Web page access for Robin" });
  await web.click();
  await expect(owner.getByTestId("web-access")).toContainText("Reads public pages whose addresses your team wrote");
  await shot(owner, "employee-tools-web");
  await web.click();
  await owner.goto(`${base}/employees`);
  await shot(owner, "employees-list-github");

  // A drafted GitHub issue waits for approval, and the employee may carry on afterwards.
  await owner.goto(`${base}/kanban`);
  await newTask(owner, "Report the bug", "Robin");
  await owner.getByText("Report the bug").click();
  await owner.waitForTimeout(1500);
  await owner.getByRole("button", { name: "Start work" }).click();
  await owner.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  await expect(owner.getByLabel("Issue title for acme/web")).toHaveValue("Login button does nothing");
  await shot(owner, "approval-github-issue");
  await owner.getByLabel(/let Robin continue the task/).check();
  await owner.getByRole("button", { name: "Approve" }).click();
  await expect(owner.getByRole("link", { name: "Open on GitHub" })).toBeVisible();
  await owner.waitForTimeout(20_000); // the run that carries on after the approval finishes first
  await shot(owner, "approval-approved");

  // Code access: the employee reads a file and drafts a pull request, shown line by line.
  await owner.goto(`${base}/tools`);
  await owner.getByLabel("GitHub access for Robin").selectOption("code");
  await expect(owner.getByTestId("github-access-Robin")).toContainText("Reads code, drafts issues and pull requests");
  await shot(owner, "tools-github-code");
  await owner.goto(`${base}/kanban`);
  await newTask(owner, "Update the readme", "Robin");
  await owner.getByText("Update the readme").click();
  await owner.waitForTimeout(1500);
  await owner.getByRole("button", { name: "Start work" }).click();
  await expect(owner.getByTestId("run")).toContainText("Read README.md (27 characters)", { timeout: 40_000 });
  await shot(owner, "run-files-read");
  await owner.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  await expect(owner.getByTestId("approval-card")).toContainText("1 lines added, 1 removed.");
  await shot(owner, "approval-pull-request");
  await owner.getByRole("button", { name: "Approve" }).click();
  await expect(owner.getByTestId("approval-card").getByRole("alert")).toContainText("Not allowed yet");
  await shot(owner, "approval-refused");
  await owner.getByRole("button", { name: "Approve" }).click();
  await expect(owner.getByTestId("approval-card")).toHaveCount(0);

  // ---------- Sign-in apps: a super admin enters the server's apps with Google, Slack, Linear and Notion ----------
  await page.goto("/admin?tab=signin");
  await expect(page.getByTestId("sign-in-apps")).toBeVisible();
  await shot(page, "admin-sign-in-apps");
  await enterSignInApps(page);
  await shot(page, "admin-sign-in-apps-set");

  // ---------- Slack: paste a token, choose channels, give access, and approve a drafted message ----------
  await owner.goto(`${base}/tools`);
  const slackCard = owner.getByTestId("slack-tool");
  await pretendSignIns(owner);
  await slackCard.getByText("Or paste a token instead").click();
  await slackCard.scrollIntoViewIfNeeded();
  await shot(owner, "tools-slack-connect");
  await slackCard.getByRole("button", { name: "Sign in with Slack" }).click();
  await expect(slackCard).toContainText("Acme");
  await slackCard.scrollIntoViewIfNeeded();
  await shot(owner, "tools-slack-channels");
  await slackCard.getByRole("checkbox", { name: "#general" }).check();
  await slackCard.getByRole("checkbox", { name: "#leads" }).check();
  await slackCard.getByRole("button", { name: "Save channels" }).click();
  await expect(owner.getByTestId("slack-channel-leads")).toContainText("Private");
  await owner.getByLabel("Slack access for Robin").selectOption("post");
  await expect(owner.getByTestId("slack-access-Robin")).toContainText("Reads and drafts messages");
  await owner.getByTestId("slack-access-Robin").scrollIntoViewIfNeeded();
  await shot(owner, "tools-slack-connected");
  await owner.goto(`${profile}?tab=tools`);
  await shot(owner, "employee-tools-slack");
  await owner.goto(`${base}/kanban`);
  await newTask(owner, "Announce the launch", "Robin");
  await owner.getByText("Announce the launch").click();
  await owner.waitForTimeout(1500);
  await owner.getByRole("button", { name: "Start work" }).click();
  await owner.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  await expect(owner.getByTestId("approval-card")).toContainText("Post a message in Slack #general");
  await shot(owner, "approval-slack-message");
  await owner.getByRole("button", { name: "Approve" }).click();
  await expect(owner.getByRole("link", { name: "Open in Slack" })).toBeVisible();
  await shot(owner, "approval-slack-posted");
  await owner.waitForTimeout(1000);

  // ---------- Linear: paste a key, choose teams, give access, and approve a drafted issue ----------
  await owner.goto(`${base}/tools`);
  const linearCard = owner.getByTestId("linear-tool");
  await pretendSignIns(owner);
  await linearCard.getByText("Or paste a token instead").click();
  await linearCard.scrollIntoViewIfNeeded();
  await shot(owner, "tools-linear-connect");
  await linearCard.getByRole("button", { name: "Sign in with Linear" }).click();
  await expect(linearCard).toContainText("Acme");
  await linearCard.scrollIntoViewIfNeeded();
  await shot(owner, "tools-linear-teams");
  await linearCard.getByRole("checkbox", { name: "ENG" }).check();
  await linearCard.getByRole("button", { name: "Save teams" }).click();
  await expect(owner.getByTestId("linear-team-ENG")).toContainText("Engineering");
  await owner.getByLabel("Linear access for Robin").selectOption("write");
  await expect(owner.getByTestId("linear-access-Robin")).toContainText("drafts issues");
  await owner.getByTestId("linear-access-Robin").scrollIntoViewIfNeeded();
  await shot(owner, "tools-linear-connected");
  await owner.goto(`${profile}?tab=tools`);
  await shot(owner, "employee-tools-linear");
  await owner.goto(`${base}/kanban`);
  await newTask(owner, "Plan the sprint", "Robin");
  await owner.getByText("Plan the sprint").click();
  await owner.waitForTimeout(1500);
  await owner.getByRole("button", { name: "Start work" }).click();
  await owner.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  await expect(owner.getByTestId("approval-card")).toContainText("Create a Linear issue in ENG: Plan the sprint");
  await shot(owner, "approval-linear-issue");
  await owner.getByRole("button", { name: "Approve" }).click();
  await expect(owner.getByRole("link", { name: "Open in Linear" })).toBeVisible();
  await shot(owner, "approval-linear-created");
  await owner.waitForTimeout(1000);

  // ---------- Notion: paste a token, choose pages, give access, and approve a drafted page ----------
  await owner.goto(`${base}/tools`);
  const notionCard = owner.getByTestId("notion-tool");
  await pretendSignIns(owner);
  await notionCard.getByText("Or paste a token instead").click();
  await notionCard.scrollIntoViewIfNeeded();
  await shot(owner, "tools-notion-connect");
  await notionCard.getByRole("button", { name: "Sign in with Notion" }).click();
  await expect(notionCard).toContainText("Acme");
  await notionCard.scrollIntoViewIfNeeded();
  await shot(owner, "tools-notion-pages");
  await notionCard.getByRole("checkbox", { name: "Company handbook" }).check();
  await notionCard.getByRole("button", { name: "Save pages" }).click();
  await expect(owner.getByTestId("notion-item-Company handbook")).toContainText("Page");
  await owner.getByLabel("Notion access for Robin").selectOption("write");
  await expect(owner.getByTestId("notion-access-Robin")).toContainText("drafts new pages");
  await owner.getByTestId("notion-access-Robin").scrollIntoViewIfNeeded();
  await shot(owner, "tools-notion-connected");
  await owner.goto(`${profile}?tab=tools`);
  await shot(owner, "employee-tools-notion");
  await owner.goto(`${base}/kanban`);
  await newTask(owner, "Draft the onboarding guide", "Robin");
  await owner.getByText("Draft the onboarding guide").click();
  await owner.waitForTimeout(1500);
  await owner.getByRole("button", { name: "Start work" }).click();
  await owner.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  await expect(owner.getByTestId("approval-card")).toContainText("Create a Notion page: Onboarding guide");
  await shot(owner, "approval-notion-page");
  await owner.getByRole("button", { name: "Approve" }).click();
  await expect(owner.getByRole("link", { name: "Open in Notion" })).toBeVisible();
  await shot(owner, "approval-notion-created");
  await owner.waitForTimeout(1000);

  // ---------- Gmail: sign in with Google, limit what is read, give access, and approve a drafted email ----------
  await owner.goto(`${base}/tools`);
  const gmailCard = owner.getByTestId("gmail-access-Robin");
  const gmailTool = owner.getByTestId("gmail-tool");
  await gmailCard.scrollIntoViewIfNeeded();
  await shot(owner, "tools-gmail-connect");
  await owner.route("https://accounts.google.com/**", (route) => {
    const sent = new URL(route.request().url());
    // The permissions asked for say which service this is; the pretend Google gives that service's account.
    const asked = sent.searchParams.get("scope") ?? "";
    const code = asked.includes("calendar") ? "cal" : asked.includes("drive") ? "drive" : "good";
    const back = `${sent.searchParams.get("redirect_uri")}?code=${code}&state=${encodeURIComponent(sent.searchParams.get("state")!)}`;
    return route.fulfill({ status: 302, headers: { location: back } });
  });
  await gmailCard.getByRole("button", { name: "Connect with Google" }).click();
  await expect(gmailCard).toContainText("ops@acme.test", { timeout: 15_000 });
  await gmailCard.getByLabel(/Emails Robin may read/).fill("label:support newer_than:7d");
  await gmailCard.getByRole("button", { name: "Save search" }).click();
  await expect(owner.getByText("Search saved")).toBeVisible();
  await owner.getByLabel("Gmail access for Robin").selectOption("send");
  await expect(owner.getByTestId("gmail-access-Robin")).toContainText("drafts emails");
  await gmailTool.scrollIntoViewIfNeeded();
  await shot(owner, "tools-gmail-connected");
  await owner.goto(`${profile}?tab=tools`);
  await shot(owner, "employee-tools-gmail");
  await owner.goto(`${base}/kanban`);
  await newTask(owner, "Answer the client", "Robin");
  await owner.getByText("Answer the client").click();
  await owner.waitForTimeout(1500);
  await owner.getByRole("button", { name: "Start work" }).click();
  await owner.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  await expect(owner.getByTestId("approval-card")).toContainText("Send an email to sam@client.test: Your refund");
  await shot(owner, "approval-gmail-email");
  await owner.getByRole("button", { name: "Approve" }).click();
  await expect(owner.getByRole("link", { name: "Open in Gmail" })).toBeVisible();
  await shot(owner, "approval-gmail-sent");
  await owner.waitForTimeout(1000);

  // ---------- Google Calendar and Drive: an account of their own for each employee ----------
  await owner.goto(`${base}/tools`);
  const calendarCard = owner.getByTestId("calendar-access-Robin");
  const calendarTool = owner.getByTestId("calendar-tool");
  await calendarTool.scrollIntoViewIfNeeded();
  await shot(owner, "tools-calendar-connect");
  await calendarCard.getByRole("button", { name: "Connect with Google" }).click();
  await expect(calendarCard).toContainText("robin.cal@acme.test", { timeout: 15_000 });
  await owner.getByLabel("Calendar access for Robin").selectOption("write");
  await expect(owner.getByTestId("calendar-access-Robin")).toContainText("drafts events");
  const driveCard = owner.getByTestId("drive-access-Robin");
  await driveCard.scrollIntoViewIfNeeded();
  await shot(owner, "tools-drive-connect");
  await driveCard.getByRole("button", { name: "Connect with Google" }).click();
  await expect(driveCard).toContainText("robin.drive@acme.test", { timeout: 15_000 });
  await owner.getByTestId("drive-access-Robin").getByLabel(/Folder Robin may read/).fill("https://drive.google.com/drive/folders/FOLDER1AAAAAAAA?usp=sharing");
  await owner.getByTestId("drive-access-Robin").getByRole("button", { name: "Save folder" }).click();
  await expect(owner.getByTestId("drive-access-Robin")).toContainText("reads the folder Shared folder");
  await owner.getByTestId("drive-access-Robin").scrollIntoViewIfNeeded();
  await shot(owner, "tools-drive-connected");
  await owner.goto(`${base}/kanban`);
  await owner.getByRole("button", { name: "New task" }).click();
  await owner.getByLabel("Title", { exact: true }).fill("Book a meeting");
  await owner.getByLabel("Assignee", { exact: true }).selectOption({ label: "Robin" });
  await owner.getByRole("button", { name: "Create task" }).click();
  await owner.getByText("Book a meeting").click();
  await owner.waitForTimeout(1500);
  await owner.getByRole("button", { name: "Start work" }).click();
  await owner.getByRole("link", { name: "Review approval" }).click({ timeout: 30_000 });
  await expect(owner.getByTestId("approval-card")).toContainText("Add a calendar event: Budget talk");
  await shot(owner, "approval-calendar-event");
  await owner.getByTestId("approval-card").getByRole("button", { name: "Approve", exact: true }).click();
  await expect(owner.getByTestId("approval-card")).toHaveCount(0);
  await owner.waitForTimeout(1000);

  // ---------- Autonomy: above "Suggest only", subtasks are saved without asking ----------
  await owner.goto(`${profile}?tab=settings`);
  await owner.getByRole("radio", { name: /Ask before external actions/ }).click();
  await expect(owner.getByText("Autonomy updated")).toBeVisible();
  await owner.goto(`${base}/kanban`);
  await newTask(owner, "Split the launch again", "Robin");
  await owner.getByText("Split the launch again").click();
  await owner.waitForTimeout(1500);
  await owner.getByRole("button", { name: "Start work" }).click();
  await expect(owner.getByTestId("subtasks")).toContainText("Draft the announcement", { timeout: 40_000 });
  await owner.keyboard.press("Escape");

  // ---------- Approvals page, activity, dashboard ----------
  await owner.goto(`${base}/approvals`);
  await expect(owner.getByText("saved without asking")).toBeVisible();
  await shot(owner, "approvals-page");
  await owner.goto(`${base}/activity`);
  await shot(owner, "activity");
  await owner.getByLabel("Filter by employee").selectOption({ label: "Robin" });
  await shot(owner, "activity-filtered");
  await owner.goto(base);
  await shot(owner, "dashboard");
  await owner.goto(`${profile}?tab=tasks`);
  await shot(owner, "employee-tasks");
  await owner.goto(`${base}/kanban`);
  await shot(owner, "kanban-board-busy");

  // ---------- Organization, members, projects ----------
  await owner.goto(`${base}/organization`);
  await expect(owner.getByTestId("org-total")).toHaveCount(8);
  await shot(owner, "organization-overview");
  await owner.getByRole("tab", { name: "Settings" }).click();
  await shot(owner, "organization-settings");
  await owner.getByRole("tab", { name: "History" }).click();
  await expect(owner.getByTestId("history-row").first()).toBeVisible();
  await shot(owner, "organization-history");
  await owner.goto(`${base}/members`);
  await owner.getByLabel("Email").fill("omar@northwind.example.test");
  await owner.getByRole("button", { name: "Create invitation link" }).click();
  const mateLink = await owner.getByLabel("Invitation link").inputValue();
  await shot(owner, "members-invite");
  const mate = await join(browser, mateLink, "Omar Rahimi");
  await owner.reload();
  await shot(owner, "members");
  await mate.close();
  await owner.goto(`${base}/projects`);
  await shot(owner, "projects");
  await owner.getByRole("button", { name: "Rename Customer Portal" }).click();
  await shot(owner, "projects-rename");
  await owner.getByRole("button", { name: "Cancel" }).click();
  await owner.goto(`${base}/team`);
  await owner.getByRole("button", { name: /^Switch project/ }).click();
  await shot(owner, "project-switcher");
  await owner.keyboard.press("Escape");

  // ---------- A suspended organization is read-only ----------
  await page.goto("/admin?tab=customers");
  await page.getByRole("button", { name: "Suspend Northwind Studio" }).click();
  await shot(page, "admin-suspend-confirm");
  await page.getByRole("dialog").getByRole("button", { name: "Suspend" }).click();
  await expect(page.getByTestId("org-row").filter({ hasText: "Northwind Studio" })).toContainText("Suspended");
  await owner.reload();
  await expect(owner.getByText("This organization is suspended.")).toBeVisible();
  await shot(owner, "org-suspended");
  await page.getByRole("button", { name: "Reactivate Northwind Studio" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Reactivate" }).click();
  await expect(page.getByRole("button", { name: "Suspend Northwind Studio" })).toBeVisible();

  // ---------- The platform admin pages ----------
  await page.goto("/admin");
  await shot(page, "admin-overview");
  await page.goto("/admin?tab=customers");
  await shot(page, "admin-customers");
  await page.getByRole("button", { name: "Northwind Studio", exact: true }).click();
  await shot(page, "admin-organization-detail");
  await page.goto("/admin?tab=projects");
  await shot(page, "admin-projects");
  await page.goto("/admin?tab=invitations");
  await shot(page, "admin-invitations");
  await page.goto("/admin?tab=users");
  await shot(page, "admin-users");
  await page.goto("/admin?tab=admins");
  await shot(page, "admin-admins");
  await page.goto("/admin?tab=log");
  await shot(page, "admin-audit-log");
  await page.goto("/admin?tab=settings");
  await shot(page, "admin-settings");
  await page.goto("/admin?tab=evals");
  await shot(page, "admin-evals");
  await page.getByRole("region", { name: "Eval cases" }).getByRole("checkbox", { name: /^job-description/ }).uncheck();
  await page.getByRole("region", { name: "Eval cases" }).getByRole("button", { name: "Run 7 evals" }).click();
  await expect(page.getByTestId("eval-run").first()).toContainText("1 of 6 passed, 1 not run", { timeout: 20_000 });
  await shot(page, "admin-evals-result");

  // ---------- The demo project (Northstar), with simulated agents ----------
  await page.goto("/p/northstar");
  await shot(page, "demo-dashboard");
  await page.goto("/p/northstar/team");
  await shot(page, "demo-org-chart");
  await page.getByRole("button", { name: "Project brief" }).click();
  await shot(page, "demo-project-brief");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Call Nadia" }).click();
  await expect(page.getByRole("complementary", { name: "Conversation" }).getByText("Hey Alex! How is it going?")).toBeVisible();
  await shot(page, "demo-call");
  await page.getByRole("complementary", { name: "Conversation" }).getByRole("button", { name: "Hang up" }).click();
  await page.getByRole("complementary", { name: "Conversation" }).getByRole("button", { name: "Close panel" }).click();
  for (const [path, name] of [
    ["/kanban", "demo-kanban"], ["/calendar", "demo-calendar"], ["/feedback", "demo-feedback"], ["/tools", "demo-tools"],
    ["/approvals", "demo-approvals"], ["/knowledge", "demo-knowledge"], ["/job-descriptions", "demo-job-descriptions"],
    ["/activity", "demo-activity"], ["/employees/nadia?tab=tools", "demo-employee-tools"], ["/employees/nadia?tab=computer", "demo-employee-computer"],
  ]) {
    await page.goto(`/p/northstar${path}`);
    await shot(page, name);
  }
});
