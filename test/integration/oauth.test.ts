/**
 * Purpose: Integration tests for OAuth sign-ins on every database, against a fake provider: the admin's client is
 *          checked before it's saved (and its secret never shown); the device flow (a code, polled); the browser flow
 *          (PKCE, back through Calomir's callback, only for the person who started it); tokens refreshed before they
 *          run out; and revoked at the provider on sign-out.
 * Dependencies: vitest, node:http, node:crypto, ../support/test-instance, ../support/test-databases, ../support/widget-packages
 */
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { packageBase64 } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ANN = { username: "ann", password: "staple kettle orbit" };
const BOB = { username: "bob", password: "lantern meadow quartz" };
const ENTRY = "c5555555-5555-4555-8555-555555555555";

describe(`OAuth sign-ins on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let provider: Server;
  let origin = "";
  let admin: supertest.Agent;
  let ann: supertest.Agent;
  let bob: supertest.Agent;
  let widget = "";
  const state = { deviceApproved: false, codes: new Map<string, string>(), refreshes: 0, revoked: [] as string[], issued: 0, expiresIn: 3600, apiTokens: [] as string[] };

  function manifest(): Record<string, unknown> {
    return {
      sdk: 1, id: "tasks", version: "1.0.0", title: "Tasks", description: "Test widget for OAuth sign-ins.", ui: { entry: "index.html" },
      services: { tasks: { label: "Tasks", url: "base", userSignIn: true, signInFlow: "oauth", testPath: "/api/me", secret: { type: "key", header: "Authorization", format: "Bearer {secret}" },
        oauth: { authorizeUrl: `${origin}/authorize`, tokenUrl: `${origin}/token`, deviceUrl: `${origin}/device`, revokeUrl: `${origin}/revoke`, scopes: ["tasks.read"], authorizeParams: { access_type: "offline" } } } },
      settings: [{ type: "services", key: "services", label: "Tasks", kinds: ["tasks"], min: 1, max: 1 }],
      actions: [{ name: "me", service: "tasks", method: "GET", path: "/api/me", fields: ["name"] }],
    };
  }

  beforeAll(async () => {
    provider = createServer((request, response) => {
      let raw = "";
      request.on("data", (chunk: Buffer) => { raw += chunk.toString(); });
      request.on("end", () => {
        const json = (status: number, value: unknown): void => { response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value)); };
        const form = new URLSearchParams(raw);
        const goodClient = form.get("client_id") === "app-1" && form.get("client_secret") === "app-secret";
        const issue = (): void => { state.issued += 1; json(200, { access_token: `access-${String(state.issued)}`, refresh_token: `refresh-${String(state.issued)}`, expires_in: state.expiresIn, token_type: "Bearer" }); };
        if (request.url === "/token") {
          if (!goodClient) {
            json(401, { error: "invalid_client" });
          } else if (form.get("grant_type") === "urn:ietf:params:oauth:grant-type:device_code") {
            if (form.get("device_code") !== "dev-1") {
              json(400, { error: "invalid_grant" });
            } else if (state.deviceApproved) {
              issue();
            } else {
              json(400, { error: "authorization_pending" });
            }
          } else if (form.get("grant_type") === "authorization_code") {
            const challenge = state.codes.get(form.get("code") ?? "");
            const verifier = form.get("code_verifier") ?? "";
            if (challenge !== undefined && challenge === createHash("sha256").update(verifier).digest("base64url")) {
              issue();
            } else {
              json(400, { error: "invalid_grant" });
            }
          } else if (form.get("grant_type") === "refresh_token" && (form.get("refresh_token") ?? "").startsWith("refresh-")) {
            state.refreshes += 1;
            state.expiresIn = 3600;
            issue();
          } else {
            json(400, { error: "invalid_grant" });
          }
        } else if (request.url === "/device") {
          json(goodClient ? 200 : 401, goodClient ? { device_code: "dev-1", user_code: "WDJB-MJHT", verification_uri: `${origin}/activate`, interval: 1, expires_in: 600 } : { error: "invalid_client" });
        } else if (request.url === "/revoke") {
          state.revoked.push(form.get("token") ?? "");
          json(200, {});
        } else if (request.url === "/api/me") {
          const token = (request.headers.authorization ?? "").replace(/^Bearer /, "");
          state.apiTokens.push(token);
          json(token.startsWith("access-") ? 200 : 401, { name: `user-with-${token}` });
        } else {
          json(404, {});
        }
      });
    });
    await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${String((provider.address() as AddressInfo).port)}`;
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    await admin.post("/api/auth/login").send(ADMIN).expect(200);
    const family = ((await admin.post("/api/admin/groups").send({ key: "family", name: "Family" })).body as { id: string }).id;
    for (const user of [ANN, BOB]) {
      const created = (await admin.post("/api/admin/users").send(user)).body as { id: string };
      await admin.put(`/api/admin/groups/${family}/members/${created.id}`).send({}).expect(204);
    }
    await admin.post("/api/admin/widget-packages").send({ data: packageBase64(manifest()) }).expect(201);
    await admin.put("/api/admin/widget-packages/tasks").send({ enabled: true }).expect(204);
    widget = ((await admin.post("/api/admin/widgets").send({ type: "tasks", title: "Tasks", allowGroups: [family], settings: { services: [{ id: ENTRY, name: "Tasks", kind: "tasks", url: origin }] } })).body as { id: string }).id;
    ann = instance.agent();
    await ann.post("/api/auth/login").send(ANN).expect(200);
    bob = instance.agent();
    await bob.post("/api/auth/login").send(BOB).expect(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await new Promise<void>((resolve) => { provider.close(() => { resolve(); }); });
  });

  const clients = `/api/admin/widgets/WIDGET/oauth-clients`;
  const clientsOf = (): string => clients.replace("WIDGET", widget);
  const start = (agent: supertest.Agent): supertest.Test => agent.post(`/api/widgets/${widget}/sign-ins/${ENTRY}/flow`).send({});
  const follow = (agent: supertest.Agent, flowId: string): supertest.Test => agent.get(`/api/widgets/${widget}/sign-ins/${ENTRY}/flow/${flowId}`);
  const me = (agent: supertest.Agent): supertest.Test => agent.post(`/api/widgets/${widget}/actions/me`).send({ service: ENTRY });

  it("asks people to wait for an admin's app, and checks the app with the provider before saving it", async () => {
    expect(JSON.stringify((await start(ann)).body)).toContain("register Calomir as an app");
    const wrong = await admin.put(`${clientsOf()}/${ENTRY}`).send({ clientId: "app-1", clientSecret: "nope" });
    expect(wrong.status).toBe(502);
    expect(JSON.stringify(wrong.body)).toContain("didn't accept this client");
    await admin.put(`${clientsOf()}/${ENTRY}`).send({ clientId: "app-1", clientSecret: "app-secret" }).expect(204);
    const listed = (await admin.get(clientsOf())).body as { redirectUri: string | null; clients: unknown[] };
    expect(listed).toEqual({ redirectUri: null, clients: [{ serviceEntryId: ENTRY, clientId: "app-1", hasSecret: true }] });
    expect(JSON.stringify((await admin.get("/api/admin/audit")).body)).not.toContain("app-secret");
    // Saving again without a secret keeps it.
    await admin.put(`${clientsOf()}/${ENTRY}`).send({ clientId: "app-1" }).expect(204);
  });

  it("signs in with the device flow while Calomir has no public address", async () => {
    const started = (await start(ann).expect(201)).body as { flowId: string; code: string; url: string };
    expect(started.code).toBe("WDJB-MJHT");
    expect(started.url).toBe(`${origin}/activate`);
    // The provider asks to wait between polls: Calomir doesn't ask sooner.
    expect(((await follow(ann, started.flowId)).body as { status: string }).status).toBe("waiting");
    state.deviceApproved = true;
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(((await follow(ann, started.flowId).expect(200)).body as { status: string }).status).toBe("done");
    expect((await me(ann)).body).toEqual({ data: { name: "user-with-access-1" } });
  });

  it("signs in with the browser flow and PKCE, back through Calomir, for its starter only", async () => {
    await admin.put("/api/admin/email").send({ enabled: false, host: "smtp.example.com", port: 587, security: "starttls", username: "m", password: "p", from: "c@example.com", publicUrl: "https://dash.example.com/" }).expect(200);
    const started = (await start(bob).expect(201)).body as { flowId: string; url: string };
    const authorize = new URL(started.url);
    expect(`${authorize.origin}${authorize.pathname}`).toBe(`${origin}/authorize`);
    expect(Object.fromEntries(authorize.searchParams)).toMatchObject({ response_type: "code", client_id: "app-1", redirect_uri: "https://dash.example.com/api/oauth/callback", scope: "tasks.read", code_challenge_method: "S256", access_type: "offline" });
    expect(started.url).not.toContain("app-secret");
    const stateParam = authorize.searchParams.get("state") ?? "";
    state.codes.set("code-bob", authorize.searchParams.get("code_challenge") ?? "");
    // Someone else can't finish Bob's sign-in.
    await ann.get(`/api/oauth/callback?state=${stateParam}&code=code-bob`).expect(404);
    const page = await bob.get(`/api/oauth/callback?state=${encodeURIComponent(stateParam)}&code=code-bob`).expect(200);
    expect(page.text).toContain("You're signed in to Tasks");
    expect(((await follow(bob, started.flowId).expect(200)).body as { status: string }).status).toBe("done");
    expect((await me(bob)).body).toEqual({ data: { name: "user-with-access-2" } });
  });

  it("says plainly when someone doesn't allow Calomir", async () => {
    const started = (await start(bob).expect(201)).body as { flowId: string; url: string };
    const stateParam = new URL(started.url).searchParams.get("state") ?? "";
    expect((await bob.get(`/api/oauth/callback?state=${encodeURIComponent(stateParam)}&error=access_denied`).expect(200)).text).toContain("didn't allow Calomir");
    const followed = await follow(bob, started.flowId);
    expect(followed.status).toBe(502);
    // Bob's earlier sign-in is untouched.
    expect((await me(bob)).body).toEqual({ data: { name: "user-with-access-2" } });
  });

  it("refreshes a token before it runs out", async () => {
    state.expiresIn = 30;
    await ann.delete(`/api/widgets/${widget}/sign-ins/${ENTRY}`).send({}).expect(204);
    // Calomir has a public address now: the browser flow.
    const started = (await start(ann).expect(201)).body as { flowId: string; url: string };
    const authorize = new URL(started.url);
    state.codes.set("code-ann", authorize.searchParams.get("code_challenge") ?? "");
    await ann.get(`/api/oauth/callback?state=${encodeURIComponent(authorize.searchParams.get("state") ?? "")}&code=code-ann`).expect(200);
    expect(((await follow(ann, started.flowId).expect(200)).body as { status: string }).status).toBe("done");
    const before = state.refreshes;
    const answer = (await me(ann)).body as { data: { name: string } };
    expect(state.refreshes).toBe(before + 1);
    expect(answer.data.name).toMatch(/^user-with-access-\d+$/);
    // Fresh now: no more refreshes.
    await me(ann).expect(200);
    expect(state.refreshes).toBe(before + 1);
  });

  it("revokes the token at the provider when someone signs out", async () => {
    await bob.delete(`/api/widgets/${widget}/sign-ins/${ENTRY}`).send({}).expect(204);
    expect(state.revoked.at(-1)).toMatch(/^refresh-\d+$/);
    expect(((await me(bob)).body as { error: { code: string } }).error.code).toBe("sign_in_needed");
  });
});
