/**
 * Purpose: Integration tests for each user's interface language, on every database.
 * Responsibilities: Only signed-in users can save a language and only supported ones; it comes back from /api/me
 *                   and /api/me/profile and sets <html lang> in the rendered page; guests get their browser's
 *                   language (Accept-Language) if supported, else the default an admin chose (Guest's preference);
 *                   a user's preferences are deleted with the user.
 * Dependencies: supertest, ../support/test-instance, ../support/test-databases
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Preference } from "../../src/db/entities/index.js";
import { createFreshDatabase, testDialect, withAppDatabase, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };

describe(`interface language on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  const webRoot = mkdtempSync(join(tmpdir(), "calomir-web-"));
  writeFileSync(join(webRoot, "index.html"), '<!doctype html><html lang="en"><head><title>Calomir</title></head><body></body></html>');

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start({ webRoot });
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("gives guests their browser's language, or English", async () => {
    expect((await instance.agent().get("/").set("Accept-Language", "de-AT,de;q=0.9,en;q=0.5")).text).toContain('<html lang="de"');
    expect((await instance.agent().get("/").set("Accept-Language", "fr-FR,fr")).text).toContain('<html lang="en"');
    expect((await instance.agent().get("/")).text).toContain('<html lang="en"');
    expect((await instance.agent().get("/api/me")).body).toMatchObject({ language: null, defaultLanguage: "en" });
  });

  it("falls back to the default language an admin chose when the device's isn't supported", async () => {
    const settings = (await admin.get("/api/admin/appearance")).body as Record<string, unknown>;
    expect((await admin.put("/api/admin/appearance").send({ ...settings, defaultLanguage: "xx" })).status).toBe(400);
    expect((await admin.put("/api/admin/appearance").send({ ...settings, defaultLanguage: "de" })).status).toBe(200);
    expect((await instance.agent().get("/").set("Accept-Language", "fr-FR,fr")).text).toContain('<html lang="de"');
    expect((await instance.agent().get("/")).text).toContain('<html lang="de"');
    expect((await instance.agent().get("/").set("Accept-Language", "en-US")).text).toContain('<html lang="en"');
    expect((await instance.agent().get("/api/me")).body).toMatchObject({ defaultLanguage: "de" });
    expect((await admin.put("/api/admin/appearance").send({ ...settings, defaultLanguage: "en" })).status).toBe(200);
  });

  it("only lets signed-in users save a supported language", async () => {
    expect((await instance.agent().put("/api/me/language").send({ language: "de" })).status).toBe(401);
    expect((await admin.put("/api/me/language").send({ language: "fr" })).status).toBe(400);
    expect((await admin.put("/api/me/language").send({ language: "de", userId: "someone-else" })).status).toBe(400);
  });

  it("saves the choice, reports it and renders it into the page, over the browser's", async () => {
    expect((await admin.put("/api/me/language").send({ language: "de" })).status).toBe(204);
    expect(((await admin.get("/api/me")).body as { language: unknown }).language).toBe("de");
    expect((await admin.get("/api/me/profile")).body).toMatchObject({ username: "admin", source: "local", sessionMethod: "local", language: "de" });
    expect((await admin.get("/").set("Accept-Language", "en-US")).text).toContain('<html lang="de"');

    expect((await admin.put("/api/me/language").send({ language: null })).status).toBe(204);
    expect((await admin.get("/").set("Accept-Language", "de")).text).toContain('<html lang="de"');
    expect((await admin.get("/").set("Accept-Language", "en-US")).text).toContain('<html lang="en"');
  });

  it("removes a user's preferences with the user", async () => {
    const created = (await admin.post("/api/admin/users").send({ username: "brief", password: "velvet kettle orbit" })).body as { id: string };
    const brief = instance.agent();
    expect((await brief.post("/api/auth/login").send({ username: "brief", password: "velvet kettle orbit" })).status).toBe(200);
    expect((await brief.put("/api/me/language").send({ language: "de" })).status).toBe(204);
    expect((await withAppDatabase(database.url, async (handle) => handle.fork().count(Preference, { owner: created.id })))).toBe(1);
    expect((await admin.delete(`/api/admin/users/${created.id}`).send({})).status).toBe(204);
    expect((await withAppDatabase(database.url, async (handle) => handle.fork().count(Preference, { owner: created.id })))).toBe(0);
  });

  it("protects Guest's preferences (the defaults): guests can't change them and they can't be deleted", async () => {
    const guestRows = async (): Promise<number> => withAppDatabase(database.url, async (handle) => handle.fork().count(Preference, { owner: "guest" }));
    const before = await guestRows();
    expect(before).toBeGreaterThan(0);
    const guest = instance.agent();
    expect((await guest.put("/api/me/language").send({ language: "de" })).status).toBe(401);
    expect((await guest.put("/api/me/appearance").send({ theme: "calomir", mode: "light" })).status).toBe(401);
    expect((await guest.put("/api/admin/appearance").send({ instanceName: "x", logo: null, defaultTheme: "calomir", defaultMode: "light", defaultLanguage: "de" })).status).toBe(401);
    expect((await admin.delete("/api/admin/users/guest").send({})).status).not.toBe(204);
    expect(await guestRows()).toBe(before);
    expect((await guest.get("/api/me")).body).toMatchObject({ language: null, defaultLanguage: "en" });
  });
});
