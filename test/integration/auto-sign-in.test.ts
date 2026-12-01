/**
 * Purpose: Integration tests for the sign-in order, automatic (silent) sign-in, and signing out of the provider.
 * Responsibilities: The default order tries nothing automatically; admins reorder methods (audited, settings.manage
 *                   only) and the sign-in options follow; /api/auth/auto tries the providers above Local accounts in
 *                   order with prompt=none, moving on when one has no session and ending quietly when none has; it
 *                   runs once per browser session; the session keeps the ID token encrypted; signing out returns the
 *                   provider's end-session URL with the hint, and doesn't sign the browser straight back in.
 * Dependencies: node:http, supertest, vitest, ../support/fake-idp, ../support/test-instance, ../support/test-databases
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Session } from "../../src/db/entities/index.js";
import { FakeIdp, type FakeIdpUser } from "../support/fake-idp.js";
import { createFreshDatabase, testDialect, withAppDatabase, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const VIEWER = { username: "viewer", password: "staple kettle orbit lantern" };

describe(`automatic sign-in on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let server: Server;
  let baseUrl: string;
  let admin: supertest.Agent;
  let first: FakeIdp;
  let second: FakeIdp;
  let bob: FakeIdpUser;
  const ids: Record<string, string> = {};

  const browser = (): supertest.Agent => supertest.agent(baseUrl);
  const order = async (): Promise<string[]> =>
    ((await admin.get("/api/admin/sign-in-order")).body as ({ kind: "local" } | { kind: "provider"; slug: string })[]).map((method) => (method.kind === "local" ? "local" : method.slug));
  const move = async (id: string, afterId: string | null): Promise<number> => (await admin.post("/api/admin/sign-in-order/move").send({ id, afterId })).status;

  /** Follows /api/auth/auto through every provider until it lands back on Calomir; returns the final location. */
  const autoSignIn = async (client: supertest.Agent, returnTo = "/home"): Promise<{ location: string; visited: string[] }> => {
    const visited: string[] = [];
    let response = await client.get("/api/auth/auto").query({ returnTo });
    for (let hop = 0; hop < 10; hop += 1) {
      expect(response.status, JSON.stringify(response.body)).toBe(302);
      const location = String(response.headers["location"]);
      const target = new URL(location, baseUrl);
      if (target.origin === baseUrl && !target.pathname.includes("/callback")) {
        return { location, visited };
      }
      if (target.origin === baseUrl) {
        response = await client.get(`${target.pathname}${target.search}`);
        continue;
      }
      visited.push(target.origin === first.issuer ? "first" : "second");
      expect(target.searchParams.get("prompt")).toBe("none");
      const back = await fetch(location, { redirect: "manual" });
      const callback = new URL(String(back.headers.get("location")));
      response = await client.get(`${callback.pathname}${callback.search}`);
    }
    throw new Error("automatic sign-in didn't finish");
  };

  beforeAll(async () => {
    first = await FakeIdp.start();
    second = await FakeIdp.start();
    bob = second.addUser({ sub: "sub-bob", preferredUsername: "bob", groups: [] });
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    server = createServer(instance.server.host.requestListener);
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    admin = browser();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    for (const [slug, name, idp] of [["first", "A First IdP", first], ["second", "B Second IdP", second]] as const) {
      const created = await admin.post("/api/admin/oidc-providers").send({ slug, displayName: name, issuer: idp.issuer, clientId: idp.clientId, clientSecret: idp.clientSecret, allowInsecureHttp: true });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      ids[slug] = (created.body as { id: string }).id;
    }
    expect((await admin.put("/api/admin/identity-mode").send({ mode: "combined" })).status).toBe(204);
    expect((await admin.post("/api/admin/users").send(VIEWER)).status).toBe(201);
  });

  afterAll(async () => {
    await new Promise<void>((resolveClose) => server.close(() => { resolveClose(); }));
    await instance.stop();
    await first.stop();
    await second.stop();
    await database.dispose();
  });

  it("starts with Local accounts first, so nothing is tried automatically", async () => {
    expect(await order()).toEqual(["local", "first", "second"]);
    const options = (await browser().get("/api/auth/options")).body as { methods: unknown[]; automatic: boolean; providers: { slug: string }[] };
    expect(options.automatic).toBe(false);
    expect(options.methods).toEqual([{ kind: "local" }, { kind: "provider", slug: "first", displayName: "A First IdP" }, { kind: "provider", slug: "second", displayName: "B Second IdP" }]);
    const { location, visited } = await autoSignIn(browser());
    expect(location).toBe("/home");
    expect(visited).toEqual([]);
  });

  it("lets only settings admins reorder, audits it, and the sign-in options follow", async () => {
    const viewer = browser();
    expect((await viewer.post("/api/auth/login").send(VIEWER)).status).toBe(200);
    expect((await viewer.get("/api/admin/sign-in-order")).status).toBe(403);
    expect((await viewer.post("/api/admin/sign-in-order/move").send({ id: "local", afterId: null })).status).toBe(403);
    expect(await move("local", ids["second"] ?? "")).toBe(204);
    expect(await order()).toEqual(["first", "second", "local"]);
    expect(await move(ids["second"] ?? "", null)).toBe(204);
    expect(await order()).toEqual(["second", "first", "local"]);
    expect(await move("nope", null)).toBe(400);
    const options = (await browser().get("/api/auth/options")).body as { automatic: boolean; providers: { slug: string }[] };
    expect(options.automatic).toBe(true);
    expect(options.providers.map((provider) => provider.slug)).toEqual(["second", "first"]);
    const audit = (await admin.get("/api/admin/audit")).body as { action: string }[];
    expect(audit.filter((entry) => entry.action === "settings.signInOrder.move")).toHaveLength(2);
    expect(await move(ids["first"] ?? "", null)).toBe(204);
    expect(await order()).toEqual(["first", "second", "local"]);
  });

  it("tries the providers above Local in order, silently, and signs in with the first that has a session", async () => {
    first.currentUser = undefined;
    second.currentUser = bob;
    const client = browser();
    const { location, visited } = await autoSignIn(client);
    expect(visited).toEqual(["first", "second"]);
    expect(location).toBe("/home");
    const me = (await client.get("/api/me")).body as { principal: { kind: string; username?: string } };
    expect(me.principal).toMatchObject({ kind: "user", username: "bob" });
  });

  it("ends quietly where it started when nobody is signed in at any provider, and runs once per browser session", async () => {
    first.currentUser = undefined;
    second.currentUser = undefined;
    const client = browser();
    const tried = await autoSignIn(client, "/settings");
    expect(tried.visited).toEqual(["first", "second"]);
    expect(tried.location).toBe("/settings");
    expect(((await client.get("/api/me")).body as { principal: { kind: string } }).principal.kind).toBe("guest");
    // The same browser isn't sent round again, even once someone signs in at a provider.
    second.currentUser = bob;
    const again = await autoSignIn(client, "/settings");
    expect(again.visited).toEqual([]);
  });

  it("keeps the ID token encrypted, and signing out also signs out of the provider", async () => {
    first.currentUser = undefined;
    second.currentUser = bob;
    const client = browser();
    await autoSignIn(client);
    const stored = await withAppDatabase(database.url, async (handle) => handle.fork().find(Session, { method: "oidc" }));
    expect(stored.length).toBeGreaterThan(0);
    expect(stored.every((session) => typeof session.idTokenCiphertext === "string" && !session.idTokenCiphertext.startsWith("eyJ"))).toBe(true);

    const signedOut = await client.post("/api/auth/logout").send({});
    expect(signedOut.status).toBe(200);
    const end = new URL((signedOut.body as { endSessionUrl: string }).endSessionUrl);
    expect(end.origin).toBe(second.issuer);
    expect(end.searchParams.get("post_logout_redirect_uri")).toBe(`${baseUrl}/signin?signed_out`);
    expect(end.searchParams.get("client_id")).toBe(second.clientId);
    expect(end.searchParams.get("id_token_hint")).toMatch(/^eyJ/);
    expect(JSON.stringify(signedOut.body)).not.toContain("refresh");
    await fetch(end, { redirect: "manual" });
    expect(second.currentUser).toBeUndefined();
    // Not signed straight back in: this browser has done its automatic attempt.
    expect((await autoSignIn(client)).visited).toEqual([]);
  });

  it("signs out of Calomir only for a local session", async () => {
    const client = browser();
    expect((await client.post("/api/auth/login").send(VIEWER)).status).toBe(200);
    const signedOut = await client.post("/api/auth/logout").send({});
    expect(signedOut.status).toBe(200);
    expect(signedOut.body).toEqual({});
  });
});
