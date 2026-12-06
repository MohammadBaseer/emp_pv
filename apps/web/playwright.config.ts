import { randomBytes } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.PORT ?? 3000);
const API_PORT = 4100;
// Set E2E_BASE_URL to run against already running servers; then also set E2E_EMAIL and E2E_PASSWORD.
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`;
// Test-only account in the in-memory database; workers inherit these from the main process.
process.env.E2E_EMAIL ??= "e2e@example.test";
process.env.E2E_PASSWORD ??= randomBytes(16).toString("hex");

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL, trace: "on-first-retry", viewport: { width: 1440, height: 900 } },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium",
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, storageState: "test-results/.auth.json" },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : [
        {
          command: "pnpm --filter @uswah/api exec tsx tests/e2e-server.ts",
          url: `http://localhost:${API_PORT}/api/v1/health`,
          reuseExistingServer: false,
          env: {
            PORT: String(API_PORT),
            WEB_ORIGIN: baseURL,
            SEED_USER_NAME: "E2E User",
            SEED_USER_EMAIL: process.env.E2E_EMAIL,
            SEED_USER_PASSWORD: process.env.E2E_PASSWORD,
            PLATFORM_ADMIN_EMAILS: process.env.E2E_EMAIL,
          },
        },
        {
          command: `pnpm run build && pnpm run start -p ${PORT}`,
          url: baseURL,
          reuseExistingServer: false,
          timeout: 180_000,
          env: { API_URL: `http://localhost:${API_PORT}` },
        },
      ],
});
