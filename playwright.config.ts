// Purpose: Playwright config for browser tests in test/e2e. Each test file starts its own server
// process (see test/e2e/server-process.ts), so tests never share state.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "test/e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 60_000,
  workers: 1,
  reporter: [["list"]],
  use: { headless: true, trace: "retain-on-failure" },
});
