// Purpose: Vitest projects. "unit" needs nothing external; "integration" boots the real server
// against the database named by CALOMIR_TEST_DB (sqlite | postgres | mariadb), one at a time;
// "arr" runs against real Sonarr and Radarr containers (npm run arr:up).
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { extends: true, test: { name: "unit", include: ["test/unit/**/*.test.ts", "src/**/*.test.ts"] } },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["test/integration/**/*.test.ts"],
          fileParallelism: false,
          testTimeout: 60_000,
          hookTimeout: 120_000,
        },
      },
      {
        // Real Sonarr and Radarr (`npm run arr:up`): checks the API contract the calendar relies on.
        extends: true,
        test: { name: "arr", include: ["test/arr/**/*.test.ts"], fileParallelism: false, testTimeout: 120_000, hookTimeout: 180_000 },
      },
    ],
  },
});
