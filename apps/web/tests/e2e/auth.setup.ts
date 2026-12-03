import { expect, test as setup } from "@playwright/test";

setup("sign in once for the other tests", async ({ page }) => {
  const res = await page.request.post("/api/auth/sign-in/email", {
    headers: { origin: new URL(setup.info().project.use.baseURL!).origin },
    data: { email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD },
  });
  expect(res.ok()).toBe(true);
  await page.context().storageState({ path: "test-results/.auth.json" });
});
