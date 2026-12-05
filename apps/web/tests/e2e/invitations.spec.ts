import { randomBytes } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";

/** Next.js renders a hidden route announcer with role="alert"; match only the app's own alerts. */
const appAlert = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');

/** A signed-out browser (the default context is signed in as the platform admin). */
async function signedOut(browser: Browser) {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, storageState: { cookies: [], origins: [] } });
  return context.newPage();
}

async function acceptAsNewUser(page: Page, url: string, name: string, orgName: string) {
  await page.goto(url);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Join ${orgName}`);
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Repeat password").fill("short");
  await page.getByLabel("Choose a password").fill("short");
  await page.getByRole("button", { name: "Create account and join" }).click();
  await expect(appAlert(page)).toHaveText("Use at least 12 characters for your password.");
  const password = randomBytes(12).toString("hex");
  await page.getByLabel("Choose a password").fill(password);
  await page.getByLabel("Repeat password").fill(password);
  await page.getByRole("button", { name: "Create account and join" }).click();
  // The start page opens the organization's project, or asks for a first one.
  await expect(page).toHaveURL(/\/(start(\?org=[0-9a-f-]{36})?|p\/[0-9a-f-]{36}\/team)$/);
}

/** The new owner of an empty organization names its first project on the start page. */
async function createFirstProject(page: Page, orgName: string) {
  await expect(page.getByText(`Add a first project to ${orgName}.`)).toBeVisible();
  await page.getByLabel("Project name").fill("Launch");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}\/team$/);
}

const openMembers = (page: Page) => page.getByRole("navigation").getByRole("link", { name: "Members" }).click();

test("platform admin onboards a customer, who then invites a colleague", async ({ page, browser }) => {
  const suffix = randomBytes(4).toString("hex");
  const orgName = `Acme ${suffix}`;
  const ownerEmail = `owner-${suffix}@example.test`;

  // 1. The platform admin creates the customer's organization.
  await page.goto("/admin?tab=customers");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Customers");
  await page.getByLabel("Organization name").fill(orgName);
  await expect(page.getByLabel("Web name")).toHaveValue(`acme-${suffix}`);
  await page.getByLabel("Owner's email").fill(ownerEmail);
  await page.getByRole("button", { name: "Create organization and invite owner" }).click();
  const ownerLink = await page.getByLabel("Owner invitation link").inputValue();
  expect(ownerLink).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);
  const row = page.getByTestId("org-row").filter({ hasText: orgName });
  await expect(row.locator("td").nth(2)).toHaveText("0"); // members
  await expect(row.locator("td").nth(3)).toHaveText("1"); // pending invitations

  // 2. The owner opens the link, creates an account and lands in the app.
  const owner = await signedOut(browser);
  await acceptAsNewUser(owner, ownerLink, "Olivia Owner", orgName);
  await createFirstProject(owner, orgName);
  const me = await (await owner.request.get("/api/v1/me")).json();
  expect(me.organizations).toEqual([expect.objectContaining({ name: orgName, role: "owner" })]);

  // 3. The owner invites a colleague from the Members page.
  await openMembers(owner);
  await expect(owner.getByTestId("member-row")).toHaveCount(1);
  await owner.getByLabel("Email").fill(`colleague-${suffix}@example.test`);
  await owner.getByLabel("Role", { exact: true }).selectOption("viewer");
  await owner.getByRole("button", { name: "Create invitation link" }).click();
  const colleagueLink = await owner.getByLabel("Invitation link").inputValue();
  await expect(owner.getByTestId("invitation-row")).toHaveCount(1);

  const colleague = await signedOut(browser);
  await acceptAsNewUser(colleague, colleagueLink, "Cleo Colleague", orgName);
  await expect(colleague).toHaveURL(/\/p\/[0-9a-f-]{36}\/team$/); // straight into the existing project
  await owner.reload();
  await expect(owner.getByTestId("member-row")).toHaveCount(2);
  await expect(owner.getByTestId("invitation-row")).toHaveCount(0);

  // 4. Viewers see members but cannot invite.
  await openMembers(colleague);
  await expect(colleague.getByTestId("member-row")).toHaveCount(2);
  await expect(colleague.getByRole("button", { name: "Create invitation link" })).toHaveCount(0);

  // The dashboard: a platform admin is added and removed, and both are on record.
  const colleagueEmail = `colleague-${suffix}@example.test`;
  await page.goto("/admin?tab=customers");
  await page.getByRole("tab", { name: "Platform admins" }).click();
  await page.getByLabel("Email of an existing account").fill(colleagueEmail);
  await page.getByRole("button", { name: "Save platform admin" }).click();
  const added = page.getByTestId("platform-admin-row").filter({ hasText: colleagueEmail });
  await expect(added).toContainText("Admin");
  await page.getByRole("button", { name: `Remove ${colleagueEmail}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(added).toHaveCount(0);
  await page.getByRole("tab", { name: "Audit log" }).click();
  await expect(page.getByTestId("audit-row").filter({ hasText: orgName })).toContainText("Created an organization");
  await expect(page.getByTestId("audit-row").filter({ hasText: colleagueEmail })).toContainText("Saved a platform admin");

  // 5. A used link stops working, and non-admins cannot see the platform admin page.
  await colleague.goto(ownerLink);
  await expect(appAlert(colleague)).toHaveText("This invitation has already been used");
  await colleague.goto("/admin");
  await expect(colleague.getByRole("heading", { level: 1 })).toHaveText("Page not found");
});

test("a person invited by email names their own organization, and the invitation can be resent", async ({ page, browser }) => {
  const suffix = randomBytes(4).toString("hex");
  const email = `founder-${suffix}@example.test`;
  const orgName = `Studio ${suffix}`;

  await page.goto("/admin?tab=customers");
  await page.getByRole("tab", { name: "Invitations" }).click();
  await page.getByLabel("Their email").fill(email);
  await page.getByRole("button", { name: "Send invitation" }).click();
  const link = page.getByLabel("New owner invitation link");
  const first = await link.inputValue();
  const row = page.getByTestId("platform-invitation-row").filter({ hasText: email });
  await expect(row).toContainText("Pending");
  await row.getByRole("button", { name: `Resend invitation to ${email}` }).click();
  await expect(link).not.toHaveValue(first);
  const second = await link.inputValue();

  const person = await signedOut(browser);
  await person.goto(first);
  await expect(appAlert(person)).toContainText("not valid");
  await person.goto(second);
  await expect(person.getByRole("heading", { level: 1 })).toHaveText("Create your organization");
  await person.getByLabel("Your name").fill("Fran Founder");
  const password = randomBytes(12).toString("hex");
  await person.getByLabel("Choose a password").fill(password);
  await person.getByLabel("Repeat password").fill(password);
  await person.getByRole("button", { name: "Create account and organization" }).click();
  await expect(appAlert(person)).toHaveText("Name your organization.");
  await person.getByLabel("Organization name").fill(orgName);
  await person.getByRole("button", { name: "Create account and organization" }).click();
  await createFirstProject(person, orgName);

  await page.getByLabel("Filter by status").selectOption("accepted");
  await expect(row).toContainText("Accepted");
  await expect(row).toContainText(orgName);
});

test("owners can withdraw an invitation", async ({ page, browser }) => {
  const suffix = randomBytes(4).toString("hex");
  await page.goto("/admin?tab=customers");
  await page.getByLabel("Organization name").fill(`Beta ${suffix}`);
  await page.getByLabel("Owner's email").fill(`owner-${suffix}@example.test`);
  await page.getByRole("button", { name: "Create organization and invite owner" }).click();
  const owner = await signedOut(browser);
  await acceptAsNewUser(owner, await page.getByLabel("Owner invitation link").inputValue(), "Owner", `Beta ${suffix}`);
  await createFirstProject(owner, `Beta ${suffix}`);
  await openMembers(owner);
  await owner.getByLabel("Email").fill(`late-${suffix}@example.test`);
  await owner.getByRole("button", { name: "Create invitation link" }).click();
  const link = await owner.getByLabel("Invitation link").inputValue();
  await owner.getByRole("button", { name: `Withdraw invitation for late-${suffix}@example.test` }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Withdraw" }).click();
  await expect(owner.getByTestId("invitation-row")).toHaveCount(0);

  const invitee = await signedOut(browser);
  await invitee.goto(link);
  await expect(appAlert(invitee)).toHaveText("This invitation was withdrawn");
});

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("sign-up is invitation-only", async ({ page }) => {
    await page.goto("/signup");
    await expect(page.getByText("Uswah is invitation-only right now.")).toBeVisible();
    await page.goto("/login");
    await expect(page.getByText("Got an invitation? Open the link you received.")).toBeVisible();
    const res = await page.request.post("/api/auth/sign-up/email", {
      headers: { origin: new URL(test.info().project.use.baseURL!).origin },
      data: { name: "Eve", email: "eve@example.test", password: "a-long-enough-password" },
    });
    expect(res.status()).toBe(403);
  });

  test("an invalid link explains what to do", async ({ page }) => {
    await page.goto("/invite/not-a-real-token");
    await expect(appAlert(page)).toHaveText("This invitation link is not valid. Check that you copied the whole link.");
  });
});
