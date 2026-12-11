import { expect, test } from "@playwright/test";

test("a page runs its own scripts under a policy with a fresh nonce", async ({ page }) => {
  const blocked: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) blocked.push(message.text());
  });
  const first = await page.goto("/p/northstar/kanban");
  const policy = first!.headers()["content-security-policy"];
  expect(policy).toContain("'strict-dynamic'");
  // The page works, so its own scripts were allowed.
  await page.getByRole("button", { name: /new task/i }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const second = await page.reload();
  expect(second!.headers()["content-security-policy"]).not.toBe(policy);
  expect(blocked).toEqual([]);

  // A script added to the page without the nonce does not run.
  await page.evaluate(() => {
    const div = document.createElement("div");
    div.innerHTML = '<img src="data:," onerror="window.injected = true">';
    document.body.append(div);
  });
  await expect.poll(() => blocked.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as unknown as { injected?: boolean }).injected)).toBeUndefined();
});
