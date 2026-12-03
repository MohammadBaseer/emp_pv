import { defineConfig } from "vitest/config";

// Setup applies every migration to a fresh in-memory database, which is slow on a busy machine.
export default defineConfig({ test: { hookTimeout: 60_000, testTimeout: 30_000 } });
