/**
 * Purpose: Integration tests for the setup wizard's commit (`/api/setup/finish`) and two-factor setup.
 * Responsibilities: One call saves the database, the chosen default policy, the first admin and their TOTP;
 *                   a password failing the chosen policy, or a policy requiring two-factor without it, saves
 *                   nothing; wrong codes are refused; an existing install is reported and reused.
 * Dependencies: otplib, @diademwom/db, ../../src/db/database-opener, ../support/test-instance, ../support/test-databases
 */
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseConnector } from "@diademwom/db";
import { generate } from "otplib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DataPaths } from "../../src/config/data-paths.js";
import { DatabaseOpener } from "../../src/db/database-opener.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TEST_SETUP_TOKEN, TestInstance } from "../support/test-instance.js";

const NIST = { minLength: 15, minUppercase: 0, minLowercase: 0, minDigits: 0, minSymbols: 0, minStrength: 2, disallowUsername: true, requireMfa: false };
const ADMIN = { username: "admin", password: "correct horse battery staple" };

describe(`setup wizard on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance | undefined;

  beforeEach(async () => {
    database = await createFreshDatabase();
  });

  afterEach(async () => {
    await instance?.stop();
    instance = undefined;
    await database.dispose();
  });

  /** A new instance in setup mode; `keyFrom` gives it another data directory's master.key (moving an install). */
  const setupClient = async (keyFrom?: string): Promise<ReturnType<TestInstance["agent"]>> => {
    let dataDir: string | undefined;
    if (keyFrom !== undefined) {
      dataDir = mkdtempSync(join(tmpdir(), "calomir-moved-"));
      copyFileSync(new DataPaths(keyFrom).masterKeyFile, new DataPaths(dataDir).masterKeyFile);
    }
    instance = await TestInstance.start(dataDir === undefined ? {} : { dataDir });
    return instance.agent().set("x-setup-token", TEST_SETUP_TOKEN);
  };

  const savedDatabaseUrl = (): string | undefined => {
    const file = join(instance?.dataDir ?? "", "config.json");
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { database?: { url?: string } }).database?.url : undefined;
  };

  it("offers the NIST-based policy", async () => {
    const client = await setupClient();
    expect((await client.get("/api/setup/status")).body).toMatchObject({ step: "database", recommendedPolicy: NIST });
  });

  it("saves the database, policy, admin and two-factor sign-in together", async () => {
    const client = await setupClient();
    const policy = { ...NIST, requireMfa: true };
    const started = await client.post("/api/setup/mfa/start").send({ username: ADMIN.username });
    expect(started.status).toBe(200);
    const { secret, otpauthUri } = started.body as { secret: string; otpauthUri: string };
    expect(otpauthUri).toContain("Calomir");
    expect((await client.post("/api/setup/mfa/verify").send({ code: "000000" })).status).toBe(400);
    expect((await client.post("/api/setup/mfa/verify").send({ code: await generate({ secret }) })).status).toBe(204);

    const finished = await client.post("/api/setup/finish").send({ database: { url: database.url, acknowledgeForeignTables: false }, policy, admin: ADMIN, mfa: true });
    expect(finished.status, JSON.stringify(finished.body)).toBe(200);
    const result = finished.body as { step: string; alreadySetUp: boolean; recoveryCodes: string[] };
    expect(result).toMatchObject({ step: "complete", alreadySetUp: false });
    expect(result.recoveryCodes).toHaveLength(8);
    expect(savedDatabaseUrl()).toBe(database.url);

    const browser = instance?.agent();
    const first = await browser?.post("/api/auth/login").send(ADMIN);
    expect(first?.body).toMatchObject({ mfaRequired: true });
    const challenge = (first?.body as { challenge: string }).challenge;
    const code = await generate({ secret, epoch: Math.floor(Date.now() / 1000) + 30 });
    expect((await browser?.post("/api/auth/login/mfa").send({ challenge, code }))?.status).toBe(200);
    expect((await browser?.get("/api/admin/password-policy"))?.body).toMatchObject(policy);
  });

  it("saves nothing when the password fails the chosen policy, or two-factor is required but missing", async () => {
    const client = await setupClient();
    const short = await client.post("/api/setup/finish").send({ database: { url: database.url }, policy: NIST, admin: { username: "admin", password: "short horse 1" } });
    expect(short.status).toBe(400);
    expect((short.body as { error: { issues: string[] } }).error.issues.join(" ")).toContain("15");

    const needsMfa = await client.post("/api/setup/finish").send({ database: { url: database.url }, policy: { ...NIST, requireMfa: true }, admin: ADMIN, mfa: false });
    expect(needsMfa.status).toBe(400);
    const unconfirmed = await client.post("/api/setup/finish").send({ database: { url: database.url }, policy: NIST, admin: ADMIN, mfa: true });
    expect(unconfirmed.status).toBe(400);

    expect(savedDatabaseUrl()).toBeUndefined();
    expect((await client.get("/api/setup/status")).body).toMatchObject({ step: "database" });
    const check = await client.post("/api/setup/database/check").send({ url: database.url });
    expect(check.body).toMatchObject({ existingInstallation: false, foreignTables: [] });
  });

  it("reports an existing install and reuses it as is, with its master.key", async () => {
    const first = await TestInstance.start();
    await first.completeSetup(database.url);
    await first.stop(true);

    const client = await setupClient(first.dataDir);
    const check = await client.post("/api/setup/database/check").send({ url: database.url });
    expect(check.body).toMatchObject({ existingInstallation: true });
    const finished = await client.post("/api/setup/finish").send({ database: { url: database.url }, policy: NIST, admin: { username: "someone", password: "a different long passphrase" } });
    expect(finished.status, JSON.stringify(finished.body)).toBe(200);
    expect(finished.body).toMatchObject({ alreadySetUp: true, recoveryCodes: [] });
    const signIn = await instance?.agent().post("/api/auth/login").send({ username: "admin", password: "correct horse battery" });
    expect(signIn?.status).toBe(200);
  });

  it("won't reuse an install set up with another master.key, and saves nothing", async () => {
    const first = await TestInstance.start();
    await first.completeSetup(database.url);
    await first.stop();

    const client = await setupClient();
    const check = await client.post("/api/setup/database/check").send({ url: database.url });
    expect(check.body).toMatchObject({ existingInstallation: false, otherKey: true });
    const finished = await client.post("/api/setup/finish").send({ database: { url: database.url }, policy: NIST, admin: { username: "someone", password: "a different long passphrase" } });
    expect(finished.status).toBe(409);
    expect(JSON.stringify(finished.body)).toContain("different master.key");
    expect(savedDatabaseUrl()).toBeUndefined();
  });

  it("won't reuse an install from before 1.1.0-alpha.9", async () => {
    const first = await TestInstance.start();
    await first.completeSetup(database.url);
    await first.stop();
    // As if an earlier Calomir had run a migration this version doesn't have.
    const orm = await new DatabaseOpener(new DatabaseConnector(), "migrations").connect(database.url);
    try {
      await orm.em.getConnection().execute(`insert into calomir_migrations (name, executed_at) values ('Migration20261126042333_initial_schema', ${testDialect === "sqlite" ? "'2026-11-26 00:00:00'" : "current_timestamp"})`);
    } finally {
      await orm.close(true);
    }

    const client = await setupClient();
    const check = await client.post("/api/setup/database/check").send({ url: database.url });
    expect(check.body).toMatchObject({ existingInstallation: false, olderInstallation: true });
    const finished = await client.post("/api/setup/finish").send({ database: { url: database.url }, policy: NIST, admin: { username: "someone", password: "a different long passphrase" } });
    expect(finished.status).toBe(409);
    expect(JSON.stringify(finished.body)).toContain("older Calomir");
  });
});
