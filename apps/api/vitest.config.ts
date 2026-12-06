import { defineConfig } from "vitest/config";

// Setup applies every migration to a fresh in-memory database, which is slow on a busy machine.
// Each test file holds its own in-memory database, so too many at once can run a machine out of memory.
export default defineConfig({ test: { hookTimeout: 60_000, testTimeout: 30_000, maxWorkers: 4 } });
