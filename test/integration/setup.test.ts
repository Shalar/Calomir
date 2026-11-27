/**
 * Purpose: Acceptance tests for first-run setup on the database named by CALOMIR_TEST_DB.
 * Responsibilities: Token enforcement, nothing saved after failed verification, foreign-table warning,
 *                   setup routes closing, restart into normal mode, and a single first admin.
 * Dependencies: ../support/test-instance, ../support/test-databases
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PasswordHasher } from "../../src/auth/password-hasher.js";
import { DatabaseConnector } from "@diademwom/db";
import { DatabaseOpener } from "../../src/db/database-opener.js";
import { ConflictError } from "../../src/errors/app-errors.js";
import type { DatabaseCheckResult } from "../../src/setup/database-setup.js";
import { FirstAdminCreator } from "../../src/setup/first-admin.js";
import { createFreshDatabase, runSql, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TEST_SETUP_TOKEN, TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };

describe(`setup on ${testDialect}`, () => {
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

  it("rejects setup requests without a valid token", async () => {
    instance = await TestInstance.start();
    const client = instance.agent();
    expect((await client.get("/api/setup/status")).status).toBe(401);
    expect((await client.get("/api/setup/status").set("x-setup-token", "wrong")).status).toBe(401);
    expect((await client.post("/api/setup/database").send({ url: database.url })).status).toBe(401);
    expect((await client.post("/api/setup/admin").send(ADMIN)).status).toBe(401);
    const status = await client.get("/api/setup/status").set("x-setup-token", TEST_SETUP_TOKEN);
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ step: "database" });
  });

  it("preselects SQLite on the data volume", async () => {
    instance = await TestInstance.start();
    const status = await instance.agent().get("/api/setup/status").set("x-setup-token", TEST_SETUP_TOKEN);
    expect(status.body).toMatchObject({ defaultDatabaseUrl: `sqlite:${join(instance.dataDir, "calomir.db")}` });
  });

  it("saves nothing when verification fails", async () => {
    instance = await TestInstance.start();
    const client = instance.agent().set("x-setup-token", TEST_SETUP_TOKEN);
    const badUrl = failingUrlFor(database.url);
    const check = await client.post("/api/setup/database/check").send({ url: badUrl });
    expect(check.status).toBe(200);
    expect((check.body as DatabaseCheckResult).report.ok).toBe(false);
    const apply = await client.post("/api/setup/database").send({ url: badUrl });
    expect(apply.status).toBe(422);
    expect(existsSync(join(instance.dataDir, "config.json"))).toBe(false);
    expect((await client.get("/api/setup/status")).body).toMatchObject({ step: "database" });
  });

  it("shows every verify check result", async () => {
    instance = await TestInstance.start();
    const check = await instance.agent().set("x-setup-token", TEST_SETUP_TOKEN).post("/api/setup/database/check").send({ url: database.url });
    const names = (check.body as DatabaseCheckResult).report.orderedChecks.map((c) => c.name);
    expect(names).toEqual(["connection", "credentials", "serverVersion", "permissions", "json"]);
    expect((check.body as DatabaseCheckResult).report.ok).toBe(true);
  });

  it("warns about unrelated tables and never modifies them", async () => {
    await runSql(database.url, "create table legacy_things (id integer primary key, label varchar(32))");
    await runSql(database.url, "insert into legacy_things (id, label) values (1, 'keep me')");
    instance = await TestInstance.start();
    const client = instance.agent().set("x-setup-token", TEST_SETUP_TOKEN);

    const check = await client.post("/api/setup/database/check").send({ url: database.url });
    expect((check.body as DatabaseCheckResult).foreignTables).toEqual(["legacy_things"]);
    const refused = await client.post("/api/setup/database").send({ url: database.url });
    expect(refused.status).toBe(409);
    expect(existsSync(join(instance.dataDir, "config.json"))).toBe(false);

    const accepted = await client.post("/api/setup/database").send({ url: database.url, acknowledgeForeignTables: true });
    expect(accepted.status).toBe(200);
    expect(await runSql(database.url, "select id, label from legacy_things")).toEqual([{ id: 1, label: "keep me" }]);
  });

  it("closes every setup route after completion and switches to normal mode", async () => {
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    const client = instance.agent().set("x-setup-token", TEST_SETUP_TOKEN);
    expect((await client.get("/api/mode")).body).toEqual({ mode: "normal" });
    for (const [method, path] of [["get", "/api/setup/status"], ["post", "/api/setup/database"], ["post", "/api/setup/admin"], ["post", "/api/setup/database/check"]] as const) {
      const response = method === "get" ? await client.get(path) : await client.post(path).send({ url: database.url, ...ADMIN });
      expect(response.status, `${method} ${path}`).toBe(404);
    }
    const config: unknown = JSON.parse(readFileSync(join(instance.dataDir, "config.json"), "utf8"));
    expect(config).toMatchObject({ database: { url: database.url } });
  });

  it("goes straight to normal mode after a restart, and keeps one first admin", async () => {
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    const dataDir = instance.dataDir;
    await instance.stop(true);

    instance = await TestInstance.start({ dataDir });
    expect(instance.server.mode()).toBe("normal");
    expect(instance.server.setupToken).toBeUndefined();
    const login = await instance.agent().post("/api/auth/login").send(ADMIN);
    expect(login.status).toBe(200);
    await instance.stop();

    const opener = new DatabaseOpener(new DatabaseConnector(), "migrations");
    const handle = await opener.openAndMigrate(database.url);
    try {
      const creator = new FirstAdminCreator(new PasswordHasher());
      await expect(creator.create(handle, { username: "intruder", displayName: "x", email: undefined, password: "another long password" }, false))
        .rejects.toBeInstanceOf(ConflictError);
    } finally {
      await handle.close();
    }
    instance = undefined;
  });

  it("creates only one first admin when two requests race", async () => {
    instance = await TestInstance.start();
    const client = instance.agent().set("x-setup-token", TEST_SETUP_TOKEN);
    expect((await client.post("/api/setup/database").send({ url: database.url })).status).toBe(200);
    const [first, second] = await Promise.all([
      client.post("/api/setup/admin").send(ADMIN),
      client.post("/api/setup/admin").send({ username: "admin2", password: "another long password" }),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const users = await runSql(database.url, "select username from calomir_user");
    expect(users).toHaveLength(1);
  });

  it("with DATABASE_URL set, connects at boot, skips the database step and saves no URL", async () => {
    instance = await TestInstance.start({ environmentDatabaseUrl: database.url });
    const client = instance.agent().set("x-setup-token", TEST_SETUP_TOKEN);
    expect((await client.get("/api/setup/status")).body).toMatchObject({ usesEnvironmentUrl: true, step: "admin" });
    expect((await client.post("/api/setup/database").send({ url: "sqlite:/nonexistent/ignored.db" })).status).toBe(409);
    expect((await client.post("/api/setup/admin").send(ADMIN)).status).toBe(200);
    expect(instance.server.mode()).toBe("normal");
    expect(existsSync(join(instance.dataDir, "config.json"))).toBe(false);
  });

  it("resumes at the admin step when setup was interrupted after the database step", async () => {
    instance = await TestInstance.start();
    const client = instance.agent().set("x-setup-token", TEST_SETUP_TOKEN);
    expect((await client.post("/api/setup/database").send({ url: database.url })).status).toBe(200);
    const dataDir = instance.dataDir;
    await instance.stop(true);

    instance = await TestInstance.start({ dataDir });
    expect(instance.server.mode()).toBe("setup");
    const status = await instance.agent().get("/api/setup/status").set("x-setup-token", TEST_SETUP_TOKEN);
    expect(status.body).toMatchObject({ step: "admin" });
  });
});

/** A URL for the same server that must fail verification (wrong password, or an unwritable SQLite path). */
function failingUrlFor(url: string): string {
  if (url.startsWith("sqlite:")) {
    return "sqlite:/proc/calomir-cannot-write-here/test.db";
  }
  const parsed = new URL(url);
  parsed.password = "definitely-wrong";
  return parsed.toString();
}
