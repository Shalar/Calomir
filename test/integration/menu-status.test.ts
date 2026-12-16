/**
 * Purpose: Integration tests for menu apps' ping addresses, status badges and widget links, on every database.
 * Responsibilities: A ping address is saved and reaches the browser as its origin only; app status needs
 *                   menu.status and reports up (answered) or down, only for apps the viewer has that have a ping
 *                   address; the badges' preference is saved; a widget's link on an app's ping address is rewritten onto its public
 *                   address and names the app's frame; Calomir's frame page frames only an app the viewer has (or a
 *                   page under it), only for Calomir's own page.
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
const VIEWER = { username: "viewer", password: "velvet kettle orbit" };
const ENTRY = "e1111111-1111-4111-8111-111111111111";

describe(`menu apps' ping addresses and status on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let app: Server;
  let origin = "";
  let admin: supertest.Agent;
  let viewer: supertest.Agent;
  let team = "";
  const items: Record<string, string> = {};
  let widget = "";
  let pings = 0;

  beforeAll(async () => {
    app = createServer((request, response) => {
      // /health answers the widget's secret test; everything else is the app's sign-in page, counted as a ping.
      if (request.url === "/health") {
        response.writeHead(200, { "content-type": "application/json" }).end("{}");
        return;
      }
      pings += 1;
      response.writeHead(401).end("sign in");
    });
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${String((app.address() as AddressInfo).port)}`;
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    team = ((await admin.post("/api/admin/groups").send({ key: "team", name: "Team" })).body as { id: string }).id;
    const user = (await admin.post("/api/admin/users").send(VIEWER)).body as { id: string };
    expect((await admin.put(`/api/admin/groups/${team}/members/${user.id}`).send({})).status).toBe(204);
    const add = async (name: string, body: Record<string, unknown>): Promise<void> => {
      const created = await admin.post("/api/admin/menu/entries").send({ kind: "item", label: name, allowGroups: [team], ...body });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      items[name] = (created.body as { id: string }).id;
    };
    await add("Up", { url: "https://up.example/", pingUrl: `${origin}/internal/path/` });
    await add("Down", { url: "https://down.example/", pingUrl: "http://127.0.0.1:9/" });
    await add("Unpinged", { url: "https://unpinged.example/" });
    const hidden = await admin.post("/api/admin/menu/entries").send({ kind: "item", label: "Hidden", url: "https://hidden.example/", pingUrl: `${origin}/` });
    items["Hidden"] = (hidden.body as { id: string }).id;
    expect((await admin.post("/api/admin/menu/entries").send({ kind: "item", label: "Bad", url: "https://x.example/", pingUrl: "http://u:p@x:1/" })).status).toBe(400);

    const manifest = {
      sdk: 1, id: "linky", version: "1.0.0", title: "Linky", description: "Links into apps.", ui: { entry: "index.html" }, actions: [],
      services: { app: { label: "App", url: "base", testPath: "/health", secret: { type: "template" } } },
      settings: [{ type: "services", key: "services", label: "App", kinds: ["app"], min: 1, max: 1 }],
    };
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(manifest) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/linky").send({ enabled: true })).status).toBe(204);
    const site = await testedSecret(admin, { name: "App", service: "app", credential: { type: "template", address: origin } });
    const created = await admin.post("/api/admin/widgets").send({ type: "linky", title: "Linky", allowGroups: [team], settings: { services: [{ id: ENTRY, name: "App", kind: "app", url: origin, secretId: site }] } });
    widget = (created.body as { id: string }).id;
    viewer = instance.agent();
    expect((await viewer.post("/api/auth/login").send(VIEWER)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await new Promise<void>((resolve) => { app.close(() => { resolve(); }); });
  });

  it("sends a ping address to the browser as its origin only", async () => {
    const menu = (await viewer.get("/api/menu")).body as { entries: Record<string, unknown>[] };
    const up = menu.entries.find((entry) => entry["id"] === items["Up"]);
    expect(up?.["pingOrigin"]).toBe(origin);
    expect(JSON.stringify(menu)).not.toContain("/internal/path");
    expect(up).not.toHaveProperty("pingUrl");
    expect(menu.entries.find((entry) => entry["id"] === items["Unpinged"])?.["pingOrigin"]).toBeNull();
  });

  it("reports app status only with menu.status, for the viewer's own apps, checking each at most once a minute", async () => {
    expect((await viewer.get("/api/menu/status")).status).toBe(403);
    expect(((await viewer.get("/api/me")).body as { menuStatus: boolean }).menuStatus).toBe(false);
    expect((await admin.put(`/api/admin/groups/${team}/permissions/menu.status`).send({})).status).toBe(204);
    const status = await viewer.get("/api/menu/status");
    expect(status.status).toBe(200);
    // A 401 still means the app is up; nothing listens on port 9; an app without a ping address gets no badge.
    expect(status.body).toEqual({ [items["Up"] ?? ""]: "up", [items["Down"] ?? ""]: "down" });
    const before = pings;
    await viewer.get("/api/menu/status");
    expect(pings).toBe(before);
  });

  it("lets a holder turn the badges off and on", async () => {
    expect(((await viewer.get("/api/me")).body as { menuStatus: boolean }).menuStatus).toBe(true);
    expect((await viewer.put("/api/me/menu-status").send({ menuStatus: false })).status).toBe(204);
    expect(((await viewer.get("/api/me")).body as { menuStatus: boolean }).menuStatus).toBe(false);
    expect(((await viewer.get("/api/me/profile")).body as { menuStatus: boolean }).menuStatus).toBe(false);
    expect((await viewer.put("/api/me/menu-status").send({ menuStatus: "yes" })).status).toBe(400);
    expect((await viewer.put("/api/me/menu-status").send({ menuStatus: true })).status).toBe(204);
  });

  it("rewrites a widget's link on an app's ping address onto its public address, naming its frame", async () => {
    const target = await viewer.post(`/api/widgets/${widget}/link`).send({ url: `${origin}/internal/path/series/7?tab=files` });
    expect(target.body).toEqual({ url: "https://up.example/series/7?tab=files", itemId: items["Up"] });
    const redirect = await viewer.get(`/api/widgets/${widget}/open?url=${encodeURIComponent(`${origin}/internal/path/series/7`)}`).redirects(0);
    expect(redirect.headers["location"]).toBe("https://up.example/series/7");
    // An app the viewer doesn't have is never used, even on the same origin.
    expect((await viewer.post(`/api/widgets/${widget}/link`).send({ url: `${origin}/other` })).body).toEqual({ url: `${origin}/other`, itemId: null });
  });

  it("frames an app the viewer has in Calomir's frame page, only for Calomir's own page", async () => {
    const own = { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "iframe" };
    const page = await viewer.get(`/api/menu/frame/${items["Up"] ?? ""}`).set(own);
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.headers["content-security-policy"]).toContain("frame-src http: https:");
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(page.text).toContain('<iframe src="https://up.example/" title="Up" sandbox="allow-same-origin allow-scripts');
    // A widget's link: a page under the app, escaped into the page.
    const deep = await viewer.get(`/api/menu/frame/${items["Up"] ?? ""}?to=${encodeURIComponent('https://up.example/series/7?a=1&b="x"')}`).set(own);
    expect(deep.text).toContain('src="https://up.example/series/7?a=1&amp;b=%22x%22"');
    // Not under the app, not http(s), an app the viewer doesn't have, or a page that isn't Calomir's: nothing.
    expect((await viewer.get(`/api/menu/frame/${items["Up"] ?? ""}?to=${encodeURIComponent("https://attacker.example/?leak=1")}`).set(own)).status).toBe(404);
    expect((await viewer.get(`/api/menu/frame/${items["Up"] ?? ""}?to=${encodeURIComponent("javascript:alert(1)")}`).set(own)).status).toBe(404);
    expect((await viewer.get(`/api/menu/frame/${items["Hidden"] ?? ""}`).set(own)).status).toBe(404);
    // A widget's frame (opaque origin) navigating itself here is cross-site; on plain http, a widget page sends no Referer.
    expect((await viewer.get(`/api/menu/frame/${items["Up"] ?? ""}`).set({ "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Dest": "iframe" })).status).toBe(403);
    expect((await viewer.get(`/api/menu/frame/${items["Up"] ?? ""}`)).status).toBe(403);
    expect((await viewer.get(`/api/menu/frame/${items["Up"] ?? ""}`).set("Referer", "https://attacker.example/")).status).toBe(403);
    expect((await viewer.get(`/api/menu/frame/${items["Up"] ?? ""}`).set({ Host: "calomir.test", Referer: `http://calomir.test/app/${items["Up"] ?? ""}` })).status).toBe(200);
  });
});
