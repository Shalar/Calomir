/**
 * Purpose: Integration tests for menu icons: grab-and-cache and the public icon route, on every database.
 * Responsibilities: Saving an item with a remote icon (hl-) grabs it in the background; the route serves it
 *                   with a sandboxing CSP; unknown or malformed keys are 404; local icons (fa-) fetch nothing.
 * Dependencies: ../support/test-instance, ../support/test-databases, @diademwom/icon-resolver/server
 */
import { IconFetcher, MemoryIconStore } from "@diademwom/icon-resolver/server";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';

describe(`menu icons on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  const fetched: string[] = [];

  beforeAll(async () => {
    database = await createFreshDatabase();
    const fetcher = new IconFetcher({
      store: new MemoryIconStore(),
      fetch: async (url: string): Promise<Response> => {
        fetched.push(url);
        return Promise.resolve(new Response(SVG, { status: 200, headers: { "content-type": "image/svg+xml" } }));
      },
    });
    instance = await TestInstance.start({ iconFetcher: fetcher });
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("grabs a remote icon when an item is saved and serves it sandboxed", async () => {
    expect((await instance.agent().get("/api/icons/hl/plex")).status).toBe(404);
    const created = await admin.post("/api/admin/menu/entries").send({ kind: "item", label: "Plex", url: "https://plex.example", icon: "hl-plex" });
    expect(created.status).toBe(201);
    let served: supertest.Response | undefined;
    for (let attempt = 0; attempt < 50 && served?.status !== 200; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      served = await instance.agent().get("/api/icons/hl/plex");
    }
    expect(served?.status).toBe(200);
    expect(served?.headers["content-type"]).toContain("image/svg+xml");
    expect(served?.headers["content-security-policy"]).toContain("sandbox");
    expect(served?.headers["x-content-type-options"]).toBe("nosniff");
    expect(fetched.some((url) => url.includes("plex"))).toBe(true);
  });

  it("fetches nothing for icons that don't come from another site", async () => {
    const before = fetched.length;
    expect((await admin.post("/api/admin/menu/entries").send({ kind: "folder", label: "Tools", icon: "fa-toolbox" })).status).toBe(201);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(fetched.length).toBe(before);
  });

  it("answers 404 for keys it doesn't have or that aren't valid", async () => {
    expect((await instance.agent().get("/api/icons/hl/not-cached")).status).toBe(404);
    expect((await instance.agent().get("/api/icons/..%2F..%2Fetc/passwd")).status).toBe(404);
  });
});
