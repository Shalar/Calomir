// Purpose: Runs the integration suite once per database (sqlite, postgres, mariadb) and prints a summary.
// Usage: npm run db:up && npm run test:matrix [-- sqlite postgres]   (defaults to all three)
import { spawnSync } from "node:child_process";

const databases = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ["sqlite", "postgres", "mariadb"];
const results = [];
for (const database of databases) {
  console.log(`\n=== Integration tests on ${database} ===`);
  const run = spawnSync("npx", ["vitest", "run", "--project", "integration"], {
    stdio: "inherit",
    env: { ...process.env, CALOMIR_TEST_DB: database },
  });
  results.push({ database, passed: run.status === 0 });
}
console.log("\n=== Summary ===");
for (const { database, passed } of results) {
  console.log(`${passed ? "PASS" : "FAIL"}  ${database}`);
}
process.exit(results.every((result) => result.passed) ? 0 : 1);
