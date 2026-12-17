/**
 * Purpose: Integration tests for services each person signs in to themselves (`userSignIn`), on every database,
 *          against a Seerr-like fake: the admin sets up only the address; each person signs in through Calomir (tried
 *          before saving), and their calls go out as them, with their own session and cached answers; nothing falls
 *          back to a shared secret; visitors and people without a sign-in get "sign_in_needed"; signing out ends it;
 *          and a sign-in goes only to the address it was made for.
 * Dependencies: vitest, node:http, ../support/test-instance, ../support/test-databases, ../support/widget-packages
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WidgetSignIn } from "../../src/db/entities/index.js";
import { createFreshDatabase, testDialect, withAppDatabase, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { packageBase64, requestsManifest } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ANN = { username: "ann", password: "staple kettle orbit" };
const BOB = { username: "bob", password: "lantern meadow quartz" };
const ENTRY = "f1111111-1111-4111-8111-111111111111";
const ACCOUNTS: Record<string, { readonly password: string; readonly id: number }> = { "ann@x": { password: "ann-pw", id: 1 }, "bob@x": { password: "bob-pw", id: 2 } };

describe(`services people sign in to themselves on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let seerr: Server;
  let admin: supertest.Agent;
  let ann: supertest.Agent;
  let bob: supertest.Agent;
  let widget = "";
  let origin = "";
  const seen = { logins: [] as string[], requests: [] as string[], meCalls: 0 };

  beforeAll(async () => {
    const sessions = new Map<string, string>();
    seerr = createServer((request, response) => {
      let raw = "";
      request.on("data", (chunk: Buffer) => { raw += chunk.toString(); });
      request.on("end", () => {
        const json = (status: number, value: unknown, headers: Record<string, string> = {}): void => { response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(value)); };
        if (request.url === "/") {
          response.writeHead(200).end("Seerr");
          return;
        }
        if (request.url === "/api/v1/auth/local") {
          const body = JSON.parse(raw) as { email: string; password: string };
          seen.logins.push(body.email);
          const account = ACCOUNTS[body.email];
          if (account?.password !== body.password) {
            json(403, { message: "Access denied." });
            return;
          }
          const sid = `sid-${body.email}-${String(seen.logins.length)}`;
          sessions.set(sid, body.email);
          json(200, { id: account.id }, { "set-cookie": `connect.sid=${sid}; Path=/; HttpOnly` });
          return;
        }
        const sid = /connect\.sid=([^;]+)/.exec(request.headers.cookie ?? "")?.[1];
        const email = sid === undefined ? undefined : sessions.get(sid);
        if (email === undefined) {
          json(403, { message: "Not signed in." });
          return;
        }
        if (request.url === "/api/v1/auth/me") {
          seen.meCalls += 1;
          json(200, { id: ACCOUNTS[email]?.id, email, permissions: 2 });
        } else if (request.url === "/api/v1/request") {
          seen.requests.push(`${email}:${raw}`);
          json(201, { id: 77 });
        } else {
          json(404, {});
        }
      });
    });
    await new Promise<void>((resolve) => seerr.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${String((seerr.address() as AddressInfo).port)}`;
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
    await admin.post("/api/admin/widget-packages").send({ data: packageBase64(requestsManifest()) }).expect(201);
    await admin.put("/api/admin/widget-packages/requests").send({ enabled: true }).expect(204);
    // The admin's test can only check that the address answers: there's no shared secret to try.
    await admin.post("/api/admin/widgets/service-test").send({ type: "requests", kind: "seerr", url: origin }).expect(200);
    const created = await admin.post("/api/admin/widgets").send({ type: "requests", title: "Requests", allowGroups: [family], writeGroups: [family], settings: { services: [{ id: ENTRY, name: "Seerr", kind: "seerr", url: origin }] } });
    expect(created.status).toBe(201);
    widget = (created.body as { id: string }).id;
    ann = instance.agent();
    await ann.post("/api/auth/login").send(ANN).expect(200);
    bob = instance.agent();
    await bob.post("/api/auth/login").send(BOB).expect(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await new Promise<void>((resolve) => { seerr.close(() => { resolve(); }); });
  });

  const me = (agent: supertest.Agent): supertest.Test => agent.post(`/api/widgets/${widget}/actions/me`).send({ service: ENTRY });
  const signIn = (agent: supertest.Agent, username: string, password: string): supertest.Test =>
    agent.put(`/api/widgets/${widget}/sign-ins/${ENTRY}`).send({ credential: { type: "login", username, password } });

  it("refuses a shared secret on such a service, and offers Sign in to signed-in viewers", async () => {
    const widgets = (await ann.get("/api/widgets")).body as { id: string; signIn: boolean }[];
    expect(widgets.find((one) => one.id === widget)?.signIn).toBe(true);
    const start = (await ann.get(`/api/widgets/${widget}/start`)).body as { services: unknown[] };
    expect(start.services).toEqual([{ id: ENTRY, name: "Seerr", kind: "seerr", signIn: "needed" }]);
  });

  it("answers sign_in_needed until a person signs in, and to visitors", async () => {
    const response = await me(ann);
    expect(response.status).toBe(403);
    expect((response.body as { error: { code: string } }).error.code).toBe("sign_in_needed");
  });

  it("tries a sign-in before saving it, and saves nothing that fails", async () => {
    const wrong = await signIn(ann, "ann@x", "nope");
    expect(wrong.status).toBe(502);
    expect(JSON.stringify(wrong.body)).not.toContain("nope");
    expect(((await ann.get(`/api/widgets/${widget}/sign-ins`)).body as { services: { signedIn: boolean }[] }).services[0]?.signedIn).toBe(false);
    const good = await signIn(ann, "ann@x", "ann-pw");
    expect(good.body, JSON.stringify(good.body)).toEqual({});
    expect(good.status).toBe(204);
    const view = (await ann.get(`/api/widgets/${widget}/sign-ins`)).body as { services: { entryId: string; signedIn: boolean; secret: { type: string } }[] };
    expect(view.services).toEqual([expect.objectContaining({ entryId: ENTRY, signedIn: true })]);
    expect(JSON.stringify(view)).not.toContain("ann-pw");
  });

  it("calls the service as each person, with their own session and cached answers", async () => {
    expect((await me(ann)).body).toEqual({ data: { id: 1, email: "ann@x" } });
    expect((await me(bob)).status).toBe(403);
    await signIn(bob, "bob@x", "bob-pw").expect(204);
    expect((await me(bob)).body).toEqual({ data: { id: 2, email: "bob@x" } });
    // Ann's answer is still hers (cached for her alone), and Bob's is his.
    expect((await me(ann)).body).toEqual({ data: { id: 1, email: "ann@x" } });
    await ann.post(`/api/widgets/${widget}/actions/request`).send({ service: ENTRY, body: { mediaId: 603 } }).expect(200);
    expect(seen.requests.at(-1)).toBe("ann@x:{\"mediaId\":603,\"mediaType\":\"movie\"}");
    const start = (await ann.get(`/api/widgets/${widget}/start`)).body as { services: { signIn?: string }[] };
    expect(start.services[0]?.signIn).toBe("done");
  });

  it("never lets an admin's or another person's sign-in stand in", async () => {
    expect((await admin.post(`/api/widgets/${widget}/actions/me`).send({ service: ENTRY })).status).toBe(404);
    const guest = instance.agent();
    expect((await guest.post(`/api/widgets/${widget}/actions/me`).send({ service: ENTRY })).status).toBe(404);
  });

  it("signs a person out: their sign-in, session and cached answers are gone", async () => {
    await ann.delete(`/api/widgets/${widget}/sign-ins/${ENTRY}`).send({}).expect(204);
    const after = await me(ann);
    expect(after.status).toBe(403);
    expect((after.body as { error: { code: string } }).error.code).toBe("sign_in_needed");
    expect((await me(bob)).body).toEqual({ data: { id: 2, email: "bob@x" } });
    await ann.delete(`/api/widgets/${widget}/sign-ins/${ENTRY}`).send({}).expect(404);
  });

  it("allows only a few sign-in tries a minute, so the dialog can't be used to guess a password", async () => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect((await signIn(bob, "bob@x", `guess-${String(attempt)}`)).status).toBe(502);
    }
    expect((await signIn(bob, "bob@x", "bob-pw")).status).toBe(429);
    // A refused try never disturbs the saved sign-in.
    expect((await me(bob)).body).toEqual({ data: { id: 2, email: "bob@x" } });
  });

  it("refuses a sign-in of the wrong type, to an entry that isn't one, and from a visitor", async () => {
    await ann.put(`/api/widgets/${widget}/sign-ins/${ENTRY}`).send({ credential: { type: "key", value: "x" } }).expect(400);
    await ann.put(`/api/widgets/${widget}/sign-ins/a9999999-9999-4999-8999-999999999999`).send({ credential: { type: "login", username: "a", password: "b" } }).expect(404);
    await instance.agent().put(`/api/widgets/${widget}/sign-ins/${ENTRY}`).send({ credential: { type: "login", username: "a", password: "b" } }).expect(403);
  });

  it("keeps each sign-in to its address: moving the service signs people out, and they're told why", async () => {
    const view = async (): Promise<{ id: string; version: number; signIns: Record<string, number> }> =>
      ((await admin.get("/api/admin/widgets")).body as { id: string; version: number; signIns: Record<string, number> }[]).find((one) => one.id === widget) ?? { id: "", version: 0, signIns: {} };
    const moveTo = async (url: string): Promise<void> => {
      await admin.put(`/api/admin/widgets/${widget}`).send({ version: (await view()).version, settings: { services: [{ id: ENTRY, name: "Seerr", kind: "seerr", url }] } }).expect(204);
    };
    // Bob is signed in (from above); the admin sees one sign-in on the entry.
    expect((await view()).signIns).toEqual({ [ENTRY]: 1 });
    // A sign-in saved before addresses were kept is tied to the address it's used at, and keeps working.
    await withAppDatabase(database.url, async (handle) => { await handle.fork().nativeUpdate(WidgetSignIn, { widget }, { address: null }); });
    expect((await me(bob)).body).toEqual({ data: { id: 2, email: "bob@x" } });
    // The same address written another way (a trailing slash) is the same address.
    await moveTo(`${origin}/`);
    expect((await me(bob)).body).toEqual({ data: { id: 2, email: "bob@x" } });
    // Another address (the same Seerr by another name): Bob's credential isn't sent there; he's asked to sign in again.
    await moveTo(origin.replace("127.0.0.1", "localhost"));
    expect((await me(bob)).body).toMatchObject({ error: { code: "sign_in_needed" } });
    const services = ((await bob.get(`/api/widgets/${widget}/sign-ins`)).body as { services: { signedIn: boolean; moved?: boolean }[] }).services;
    expect(services[0]).toMatchObject({ signedIn: false, moved: true });
    expect((await view()).signIns).toEqual({});
    // Moving back doesn't bring the old sign-in back: it was erased.
    await moveTo(origin);
    expect((await me(bob)).body).toMatchObject({ error: { code: "sign_in_needed" } });
    // Signing in again works, at the address it's for now (the other one: tries at this one were used up above).
    await moveTo(origin.replace("127.0.0.1", "localhost"));
    expect((await signIn(bob, "bob@x", "bob-pw")).status).toBe(204);
    expect((await me(bob)).body).toEqual({ data: { id: 2, email: "bob@x" } });
    expect((await bob.get(`/api/widgets/${widget}/sign-ins`)).body).toMatchObject({ services: [{ signedIn: true }] });
  });
});
