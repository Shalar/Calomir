/**
 * Purpose: Integration test that configured session lifetimes (SESSION_* environment variables) take effect.
 * Responsibilities: The cookie's Max-Age follows the maximum lifetime, and the stored expiry follows the idle timeout.
 * Dependencies: supertest, ../support/test-instance, ../support/test-databases, src/config/session-lifetime
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readSessionLifetime } from "../../src/config/session-lifetime.js";
import { Session } from "../../src/db/entities/index.js";
import { createFreshDatabase, testDialect, withAppDatabase, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };

describe(`configured session lifetimes on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start({ sessionLifetime: readSessionLifetime({ SESSION_IDLE_TIMEOUT: "2h", SESSION_MAX_LIFETIME: "1d" }) });
    await instance.completeSetup(database.url, ADMIN);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("uses them for the cookie and the session's expiry", async () => {
    const signedIn = await instance.agent().post("/api/auth/login").send(ADMIN);
    expect(signedIn.status).toBe(200);
    const header: unknown = signedIn.headers["set-cookie"];
    const cookie = (Array.isArray(header) ? header.map(String) : []).find((value) => value.startsWith("calomir_session=")) ?? "";
    expect(cookie).toContain(`Max-Age=${String(24 * 60 * 60)};`);

    const sessions = await withAppDatabase(database.url, async (handle) => handle.fork().find(Session, { method: "local" }));
    const remaining = (sessions.at(-1)?.expiresAt.getTime() ?? 0) - Date.now();
    expect(remaining).toBeGreaterThan(115 * 60 * 1000);
    expect(remaining).toBeLessThanOrEqual(2 * 60 * 60 * 1000);
  });
});
