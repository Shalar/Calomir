/**
 * Purpose: Integration tests for HTTP Digest and sessions that keep several values, on every database: a Digest
 *          service (the password never sent, the server's challenge answered and its nonce reused), and a UniFi
 *          OS-like sign-in that keeps a cookie and a CSRF header together.
 * Dependencies: vitest, node:http, node:crypto, ../support/test-instance, ../support/test-databases, ../support/widget-packages, ../support/secrets
 */
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testedSecret } from "../support/secrets.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { packageBase64 } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ENTRIES = { digest: "d1111111-1111-4111-8111-111111111111", unifi: "d2222222-2222-4222-8222-222222222222", jwt: "d3333333-3333-4333-8333-333333333333", keyed: "d4444444-4444-4444-8444-444444444444" };
const md5 = (text: string): string => createHash("md5").update(text).digest("hex");

function manifest(): Record<string, unknown> {
  return {
    sdk: 1, id: "net", version: "1.0.0", title: "Network", description: "Test widget for Digest and multi-value sessions.", ui: { entry: "index.html" },
    services: {
      digest: { label: "Router", url: "base", testPath: "/status", secret: { type: "login", digest: true } },
      unifi: { label: "UniFi", url: "base", testPath: "/proxy/network/api/s/default/stat/health", secret: { type: "login", session: {
        signIn: { method: "POST", path: "/api/auth/login", json: { username: "{username}", password: "{password}" } },
        keep: { from: "cookie", names: ["TOKEN"] }, alsoKeep: [{ from: "header", name: "x-csrf-token", sendAs: "X-CSRF-Token" }],
      } } },
      jwt: { label: "Books", url: "base", secret: { type: "login", session: {
        signIn: { method: "POST", path: "/api/v1/auth/login", json: { username: "{username}", password: "{password}" } }, keep: { from: "json", path: "accessToken", sendAs: "Authorization", format: "Bearer {secret}" },
      } } },
      keyed: { label: "Requests", url: "base", testPath: "/api/v1/auth/me", secret: { type: "key", label: "Plex token", session: {
        signIn: { method: "POST", path: "/api/v1/auth/plex", json: { authToken: "{secret}" } }, keep: { from: "cookie", names: ["connect.sid"] },
      } } },
    },
    settings: [{ type: "services", key: "services", label: "Devices", kinds: ["digest", "unifi", "jwt", "keyed"], min: 1, max: 4 }],
    actions: [
      { name: "status", service: "digest", method: "GET", path: "/status", query: { verbose: { type: "boolean" } }, fields: ["ok"] },
      { name: "health", service: "unifi", method: "GET", path: "/proxy/network/api/s/default/stat/health", fields: ["data.status"] },
      { name: "keyedMe", service: "keyed", method: "GET", path: "/api/v1/auth/me", fields: ["id"] },
      { name: "books", service: "jwt", method: "GET", path: "/api/v1/app/books/recently-added", query: { time_range: { type: "integer", min: 1, max: 365 }, "page.size": { type: "fixed", value: "5" } }, fields: ["title", "query"] },
    ],
  };
}

describe(`Digest and multi-value sessions on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let server: Server;
  let admin: supertest.Agent;
  let widget = "";
  const seen = { keyedLogins: 0, keyedTokenSent: false, challenges: 0, digestOk: 0, basicSeen: false, passwordSeen: false, unifiLogins: 0, nonces: new Set<string>() };

  beforeAll(async () => {
    const nonce = "n-1";
    server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk: Buffer) => { body += chunk.toString(); });
      request.on("end", () => {
        const json = (status: number, value: unknown, headers: Record<string, string> = {}): void => { response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(value)); };
        const auth = request.headers.authorization ?? "";
        if (request.url?.startsWith("/digest/") === true) {
          seen.basicSeen ||= auth.startsWith("Basic");
          seen.passwordSeen ||= auth.includes("rt-pw");
          const fields = new Map([...auth.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/g)].map((match): [string, string] => [match[1] ?? "", match[2] ?? match[3] ?? ""]));
          const field = (name: string): string => fields.get(name) ?? "";
          const ha1 = md5("me:router:rt-pw");
          const expected = md5(`${ha1}:${field("nonce")}:${field("nc")}:${field("cnonce")}:auth:${md5(`${request.method ?? ""}:${field("uri")}`)}`);
          if (!auth.startsWith("Digest ") || field("nonce") !== nonce || field("response") !== expected || field("uri") !== request.url) {
            seen.challenges += 1;
            response.writeHead(401, { "www-authenticate": `Digest realm="router", qop="auth", nonce="${nonce}", opaque="o1"` }).end();
            return;
          }
          seen.digestOk += 1;
          seen.nonces.add(field("nc"));
          json(200, { ok: true });
          return;
        }
        if (request.url === "/unifi/api/auth/login") {
          seen.unifiLogins += 1;
          const ok = (JSON.parse(body) as { password?: string }).password === "uf-pw";
          json(ok ? 200 : 401, {}, ok ? { "set-cookie": "TOKEN=jwt-1; Path=/; HttpOnly", "x-csrf-token": "csrf-1" } : {});
          return;
        }
        if (request.url === "/keyed/api/v1/auth/plex") {
          seen.keyedLogins += 1;
          const ok = (JSON.parse(body) as { authToken?: string }).authToken === "plex-token-1";
          json(ok ? 200 : 403, ok ? { id: 7 } : {}, ok ? { "set-cookie": "connect.sid=s%3Aabc; Path=/; HttpOnly" } : {});
          return;
        }
        if (request.url === "/keyed/api/v1/auth/me") {
          seen.keyedTokenSent ||= JSON.stringify(request.headers).includes("plex-token-1");
          json((request.headers.cookie ?? "").includes("connect.sid=s%3Aabc") ? 200 : 403, { id: 7 });
          return;
        }
        if (request.url === "/jwt/api/v1/auth/login") {
          const ok = (JSON.parse(body) as { password?: string }).password === "bk-pw";
          json(ok ? 200 : 401, ok ? { accessToken: "eyJ.jwt.1", refreshToken: "r1", expires: 3600 } : {});
          return;
        }
        if (request.url?.startsWith("/jwt/api/v1/app/books/recently-added") === true) {
          const ok = request.headers.authorization === "Bearer eyJ.jwt.1";
          json(ok ? 200 : 401, [{ title: "A Book", query: new URL(request.url, "http://x").search }]);
          return;
        }
        if (request.url === "/unifi/proxy/network/api/s/default/stat/health") {
          const both = (request.headers.cookie ?? "").includes("TOKEN=jwt-1") && request.headers["x-csrf-token"] === "csrf-1";
          json(both ? 200 : 401, { data: [{ status: "ok" }] });
          return;
        }
        json(404, {});
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    await admin.post("/api/auth/login").send(ADMIN).expect(200);
    await admin.post("/api/admin/widget-packages").send({ data: packageBase64(manifest()) }).expect(201);
    await admin.put("/api/admin/widget-packages/net").send({ enabled: true }).expect(204);
    const digestSecret = await testedSecret(admin, { name: "Router", service: "digest", credential: { type: "login", username: "me", password: "rt-pw" }, allowedOrigins: [`${origin}/digest`] });
    const jwtSecret = await testedSecret(admin, { name: "Books", service: "jwt", credential: { type: "login", username: "me", password: "bk-pw" }, allowedOrigins: [`${origin}/jwt`] });
    const keyedSecret = await testedSecret(admin, { name: "Requests", service: "keyed", credential: { type: "key", value: "plex-token-1" }, allowedOrigins: [`${origin}/keyed`] });
    const unifiSecret = await testedSecret(admin, { name: "UniFi", service: "unifi", credential: { type: "login", username: "me", password: "uf-pw" }, allowedOrigins: [`${origin}/unifi`] });
    const administrators = ((await admin.get("/api/admin/groups")).body as { id: string; key: string | null }[]).find((group) => group.key === "administrators")?.id ?? "";
    widget = ((await admin.post("/api/admin/widgets").send({ type: "net", title: "Network", allowGroups: [administrators], settings: { services: [
      { id: ENTRIES.digest, name: "Router", kind: "digest", url: `${origin}/digest`, secretId: digestSecret },
      { id: ENTRIES.unifi, name: "UniFi", kind: "unifi", url: `${origin}/unifi`, secretId: unifiSecret },
      { id: ENTRIES.jwt, name: "Books", kind: "jwt", url: `${origin}/jwt`, secretId: jwtSecret },
      { id: ENTRIES.keyed, name: "Requests", kind: "keyed", url: `${origin}/keyed`, secretId: keyedSecret },
    ] } })).body as { id: string }).id;
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await new Promise<void>((resolve) => { server.close(() => { resolve(); }); });
  });

  const call = (action: string, service: string, query?: Record<string, unknown>): supertest.Test =>
    admin.post(`/api/widgets/${widget}/actions/${action}`).send({ service, ...(query === undefined ? {} : { query }) });

  it("answers Digest challenges without ever sending the password or Basic", async () => {
    expect((await call("status", ENTRIES.digest)).body).toEqual({ data: { ok: true } });
    expect((await call("status", ENTRIES.digest, { verbose: true })).body).toEqual({ data: { ok: true } });
    expect(seen.basicSeen).toBe(false);
    expect(seen.passwordSeen).toBe(false);
  });

  it("reuses the server's nonce, counting up, and answers a new one once", async () => {
    const before = seen.challenges;
    await call("status", ENTRIES.digest).expect(200);
    expect(seen.challenges).toBe(before);
    expect(seen.nonces.size).toBeGreaterThan(1);
  });

  it("sends a JWT from the sign-in's answer as a Bearer token, and query names as the service spells them", async () => {
    expect((await call("books", ENTRIES.jwt, { time_range: 30 })).body).toEqual({ data: [{ title: "A Book", query: "?time_range=30&page.size=5" }] });
  });

  it("signs in with a key (a Plex token posted once) and keeps the cookie, never sending the key on requests", async () => {
    const before = seen.keyedLogins;
    expect((await call("keyedMe", ENTRIES.keyed)).body).toEqual({ data: { id: 7 } });
    await call("keyedMe", ENTRIES.keyed).expect(200);
    expect(seen.keyedLogins - before).toBeLessThanOrEqual(1);
    expect(seen.keyedTokenSent).toBe(false);
  });

  it("keeps a cookie and a CSRF header from one UniFi sign-in, and sends both", async () => {
    expect((await call("health", ENTRIES.unifi)).body).toEqual({ data: { data: [{ status: "ok" }] } });
    const logins = seen.unifiLogins;
    await call("health", ENTRIES.unifi).expect(200);
    expect(seen.unifiLogins).toBe(logins);
  });
});
