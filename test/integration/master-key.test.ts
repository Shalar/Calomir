/**
 * Purpose: Calomir only starts with the master key its database was set up with, on every database.
 * Responsibilities: A restart with the same key works; with another key it stops with a plain message; with the key
 *                   missing it stops too, and doesn't leave a new key behind; putting the original back works again.
 * Dependencies: vitest, node:fs, ../support/test-instance, ../support/test-databases, ../../src/config/data-paths
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DataPaths } from "../../src/config/data-paths.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };

describe(`the master key on ${testDialect}`, () => {
  let database: FreshDatabase;
  let dataDir = "";
  let keyFile = "";
  let original = "";

  beforeAll(async () => {
    database = await createFreshDatabase();
    dataDir = mkdtempSync(join(tmpdir(), "calomir-key-"));
    keyFile = new DataPaths(dataDir).masterKeyFile;
    const first = await TestInstance.start({ dataDir });
    await first.completeSetup(database.url, ADMIN);
    await first.stop(true);
    original = readFileSync(keyFile, "utf8");
  });

  afterAll(async () => {
    await database.dispose();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const restart = async (): Promise<void> => {
    const instance = await TestInstance.start({ dataDir });
    expect((await instance.agent().post("/api/auth/login").send(ADMIN)).status).toBe(200);
    await instance.stop(true);
  };

  it("starts again with the same key", async () => {
    await restart();
  });

  it("refuses another key, saying what to do", async () => {
    writeFileSync(keyFile, randomBytes(32).toString("base64"), { mode: 0o600 });
    await expect(TestInstance.start({ dataDir })).rejects.toThrow("isn't the key this database was set up with");
    writeFileSync(keyFile, original, { mode: 0o600 });
    await restart();
  });

  it("refuses a missing key, without leaving a new one behind", async () => {
    rmSync(keyFile);
    await expect(TestInstance.start({ dataDir })).rejects.toThrow("Restore master.key from your backup");
    expect(existsSync(keyFile)).toBe(false);
    writeFileSync(keyFile, original, { mode: 0o600 });
    await restart();
  });
});
