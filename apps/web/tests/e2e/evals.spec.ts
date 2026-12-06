import { expect, test } from "@playwright/test";

test("a platform admin runs chosen evals and reads the results", async ({ page }) => {
  await page.goto("/admin?tab=evals");
  const cases = page.getByRole("region", { name: "Eval cases" });
  await cases.getByRole("checkbox", { name: /^job-description/ }).uncheck();
  await cases.getByRole("button", { name: "Run 7 evals" }).click();
  const run = page.getByTestId("eval-run").first();
  await expect(run).toContainText("1 of 6 passed, 1 not run", { timeout: 15_000 });
  await expect(run).toContainText("the fact is missing");
  await page.reload();
  await expect(page.getByTestId("eval-run").first()).toContainText("1 of 6 passed, 1 not run");
});
