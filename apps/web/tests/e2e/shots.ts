// Screenshots for the manual (docs/manual). Only taken when DOCS_SHOTS=1; see docs-shots.spec.ts.
import path from "node:path";
import type { Page } from "@playwright/test";

/** The manual is a separate project, at the root of this repository (uswah-docs); DOCS_DIR may point elsewhere. The tests run in apps/web. */
export const SHOT_DIR = path.resolve(process.env.DOCS_DIR ?? path.resolve(process.cwd(), "../../uswah-docs"), "site/img");

/** A picture of what is on the page now. `clip` keeps only a part of it. */
export async function shot(page: Page, name: string, options: { clip?: { x: number; y: number; width: number; height: number }; full?: boolean } = {}) {
  // Lets animations and fonts finish.
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.jpg`), type: "jpeg", quality: 80, clip: options.clip, fullPage: options.full });
}
