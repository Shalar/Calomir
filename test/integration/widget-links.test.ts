/**
 * Purpose: Integration tests for public services and for opening links from a widget, on every database.
 * Responsibilities: A public service's secret is just its address (a template with no fields): it's required,
 *                   and the service is tested and called with no credentials at all; the open route redirects (with no referrer) only to the widget's services'
 *                   origins and its declared https prefixes, refuses anything else, and hides the widget from those
 *                   who can't see it.
 * Dependencies: vitest, node:http, ../support/test-instance, ../support/test-databases, ../support/widget-packages, ../support/secrets
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { testedSecret } from "../support/secrets.js";
import { packageBase64 } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ENTRY = "b1111111-1111-4111-8111-111111111111";

function weatherManifest(): Record<string, unknown> {
  return {
    sdk: 1, id: "weather", version: "1.0.0", title: "Weather", description: "Test widget for a public service.",
    services: { meteo: { label: "Open-Meteo", url: "base", secret: { type: "template" }, testPath: "/v1/forecast" } },
    settings: [{ type: "services", key: "services", label: "Weather", kinds: ["meteo"], min: 1, max: 1 }],
    actions: [{ name: "forecast", service: "meteo", method: "GET", path: "/v1/forecast", fields: ["temperature"] }],
    links: ["https://www.imdb.com/title/"],
    ui: { entry: "index.html" },
  };
}

describe(`public services, and widget links, on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let service: Server;
  let origin = "";
  let admin: supertest.Agent;
  let widget = "";
  let site = "";
  const seen: { authorization: string | undefined; cookie: string | undefined }[] = [];

  beforeAll(async () => {
    service = createServer((request, response) => {
      seen.push({ authorization: request.headers.authorization, cookie: request.headers.cookie });
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ temperature: 21.5, elevation: 40 }));
    });
    await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${String((service.address() as AddressInfo).port)}`;
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(weatherManifest()) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/weather").send({ enabled: true })).status).toBe(204);
    const administrators = ((await admin.get("/api/admin/groups")).body as { id: string; key: string | null }[]).find((group) => group.key === "administrators")?.id ?? "";
    const withoutSecret = await admin.post("/api/admin/widgets").send({ type: "weather", title: "Weather", allowGroups: [administrators],
      settings: { services: [{ id: ENTRY, name: "Home", kind: "meteo", url: origin }] } });
    expect(withoutSecret.status).toBe(400);
    site = await testedSecret(admin, { name: "Open-Meteo", service: "meteo", credential: { type: "template", address: origin } });
    const created = await admin.post("/api/admin/widgets").send({ type: "weather", title: "Weather", allowGroups: [administrators],
      settings: { services: [{ id: ENTRY, name: "Home", kind: "meteo", url: origin, secretId: site }] } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    widget = (created.body as { id: string }).id;
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await new Promise<void>((resolve) => { service.close(() => { resolve(); }); });
  });

  it("tests and calls a public service, sending no credentials", async () => {
    expect((await admin.post("/api/admin/widgets/service-test").send({ type: "weather", kind: "meteo", url: origin, secretId: site })).status).toBe(200);
    const called = await admin.post(`/api/widgets/${widget}/actions/forecast`).send({ service: ENTRY });
    expect(called.body).toEqual({ data: { temperature: 21.5 } });
    expect(seen.every((request) => request.authorization === undefined && request.cookie === undefined)).toBe(true);
  });

  const open = (url: string | undefined, agent = admin): supertest.Test => agent.get(`/api/widgets/${widget}/open${url === undefined ? "" : `?url=${encodeURIComponent(url)}`}`).redirects(0);

  it("redirects to the service's own origin and to declared links, without a referrer", async () => {
    const onService = await open(`${origin}/dashboard?city=Berlin`);
    expect(onService.status).toBe(302);
    expect(onService.headers["location"]).toBe(`${origin}/dashboard?city=Berlin`);
    expect(onService.headers["referrer-policy"]).toBe("no-referrer");
    const declared = await open("https://www.imdb.com/title/tt0111161/");
    expect(declared.status).toBe(302);
    expect(declared.headers["location"]).toBe("https://www.imdb.com/title/tt0111161/");
  });

  it("refuses any other link", async () => {
    for (const url of ["https://evil.example/", "https://www.imdb.com/name/nm1/", "javascript:alert(1)", "data:text/html,x", `${origin.replace("127.0.0.1", "u:p@127.0.0.1")}/`]) {
      const refused = await open(url);
      expect(refused.status, url).toBe(403);
      expect(refused.headers["location"]).toBeUndefined();
    }
    expect((await open(undefined)).status).toBe(400);
  });

  it("checks a link for opening in a menu app's frame, with the same rules", async () => {
    const allowed = await admin.post(`/api/widgets/${widget}/link`).send({ url: `${origin}/dashboard` });
    expect(allowed.status).toBe(200);
    expect(allowed.body).toEqual({ url: `${origin}/dashboard`, itemId: null });
    expect((await admin.post(`/api/widgets/${widget}/link`).send({ url: "https://evil.example/" })).status).toBe(403);
    expect((await instance.agent().post(`/api/widgets/${widget}/link`).send({ url: `${origin}/dashboard` })).status).toBe(404);
  });

  it("hides the widget from people who can't see it", async () => {
    const stranger = instance.agent();
    expect((await open(`${origin}/`, stranger)).status).toBe(404);
  });
});
