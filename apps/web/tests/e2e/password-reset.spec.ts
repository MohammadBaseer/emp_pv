import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

test("a forgotten password is replaced through the emailed link", async ({ page, request }) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await page.getByLabel("Email").fill("reset@example.test");
  await page.getByRole("button", { name: "Send the link" }).click();
  await expect(page.getByRole("status")).toContainText("on its way");

  // The test API keeps its emails instead of sending them.
  const api = process.env.API_URL ?? "http://localhost:4100";
  let link = "";
  await expect.poll(async () => {
    const mails: { to: string; text: string }[] = await (await request.get(`${api}/test/mail`)).json();
    link = mails.map((m) => (m.to === "reset@example.test" ? m.text.match(/\/reset-password\?token=\S+/)?.[0] : undefined)).filter(Boolean).at(-1) ?? "";
    return link;
  }).not.toBe("");

  const password = `new-${Date.now()}-password`;
  await page.goto(link);
  await page.getByLabel("New password").fill(password);
  await page.getByLabel("Repeat the password").fill(password);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("status")).toContainText("Your password is changed");
  await page.getByRole("link", { name: "Back to sign in" }).click();
  await page.getByLabel("Email").fill("reset@example.test");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/login/);
});
