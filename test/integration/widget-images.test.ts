/**
 * Purpose: Integration tests for widget images, path parameters and status checks, on every database.
 * Responsibilities: An image action reaches the service at the filled path with the service's key and hands the
 *                   widget a data: URL; ids that could reach another endpoint never leave Calomir; a non-image answer,
 *                   an SVG the action doesn't take, a redirect and an oversized image are refused; images are cached.
 *                   A status check reports how a service answered (or that nothing did) without reading its body.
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
const ENTRY = "99999999-9999-4999-8999-999999999999";
const NOWHERE = "88888888-8888-4888-8888-888888888888";

function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

function artManifest(): Record<string, unknown> {
  return {
    sdk: 1, id: "art", version: "1.0.0", title: "Art", description: "Test widget with image actions.",
    services: { media: { label: "Media", url: "base", testPath: "/health/ok", secret: { type: "key", header: "X-Api-Key" } } },
    settings: [{ type: "services", key: "services", label: "Media", kinds: ["media"], min: 1, max: 2 }],
    actions: [
      { name: "poster", service: "media", method: "GET", path: "/items/{itemId}/poster", pathParams: { itemId: { type: "id" } }, query: { maxWidth: { type: "fixed", value: "300" } }, fields: [], format: "image", cacheSeconds: 60 },
      { name: "drawing", service: "media", method: "GET", path: "/drawing.svg", fields: [], format: "image" },
      { name: "drawingSvg", service: "media", method: "GET", path: "/drawing.svg", fields: [], format: "image", accept: ["svg"] },
      { name: "ping", service: "media", method: "GET", path: "/health/{check}", pathParams: { check: { type: "id" } }, fields: [], format: "status" },
    ],
    ui: { entry: "index.html" },
  };
}

describe(`widget images on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let service: Server;
  let secret = { id: "" };
  let origin = "";
  let admin: supertest.Agent;
  let widget = "";
  const asked: { url: string; key: string | undefined }[] = [];

  beforeAll(async () => {
    service = createServer((request, response) => {
      asked.push({ url: request.url ?? "", key: request.headers["x-api-key"] as string | undefined });
      const url = request.url ?? "";
      if (url.startsWith("/items/good/poster")) {
        response.writeHead(200, { "content-type": "image/png" }).end(png(300, 450));
      } else if (url.startsWith("/items/huge/poster")) {
        response.writeHead(200, { "content-type": "image/png" }).end(png(9000, 9000));
      } else if (url.startsWith("/items/html/poster")) {
        response.writeHead(200, { "content-type": "image/png" }).end("<html><script>alert(1)</script></html>");
      } else if (url.startsWith("/items/big/poster")) {
        response.writeHead(200, { "content-type": "image/png" }).end(Buffer.concat([png(10, 10), Buffer.alloc(2 * 1024 * 1024)]));
      } else if (url.startsWith("/items/moved/poster")) {
        response.writeHead(302, { location: "https://evil.example/steal" }).end();
      } else if (url === "/health/ok") {
        response.writeHead(200, { "content-type": "application/json" }).end("{\"secret\":\"internal detail\"}");
      } else if (url === "/health/broken") {
        response.writeHead(503).end("down");
      } else if (url === "/health/moved") {
        response.writeHead(302, { location: "https://evil.example/" }).end();
      } else if (url === "/health/endless") {
        // A body that never ends: a status check must answer without reading it.
        response.writeHead(200, { "content-type": "text/plain" });
        const timer = setInterval(() => { response.write("x".repeat(65536)); }, 5);
        response.on("close", () => { clearInterval(timer); });
      } else if (url === "/drawing.svg") {
        response.writeHead(200, { "content-type": "image/svg+xml" }).end("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\"><rect width=\"5\" height=\"5\"/></svg>");
      } else {
        response.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${String((service.address() as AddressInfo).port)}`;
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(artManifest()) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/art").send({ enabled: true })).status).toBe(204);
    // Nothing listens on port 9 (discard) on the test machine's loopback.
    const nowhere = "http://127.0.0.1:9";
    secret = { id: await testedSecret(admin, { name: "Media key", service: "media", credential: { type: "key", value: "media-key-1" }, allowedOrigins: [origin, nowhere] }) };
    const administrators = ((await admin.get("/api/admin/groups")).body as { id: string; key: string | null }[]).find((group) => group.key === "administrators")?.id ?? "";
    const created = await admin.post("/api/admin/widgets").send({ type: "art", title: "Art", allowGroups: [administrators], settings: { services: [{ id: ENTRY, name: "Media", kind: "media", url: origin, secretId: secret.id }, { id: NOWHERE, name: "Nowhere", kind: "media", url: nowhere, secretId: secret.id }] } });
    expect(created.status).toBe(201);
    widget = (created.body as { id: string }).id;
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await new Promise<void>((resolve) => { service.close(() => { resolve(); }); });
  });

  const call = (action: string, path?: Record<string, unknown>, service = ENTRY): supertest.Test =>
    admin.post(`/api/widgets/${widget}/actions/${action}`).send({ service, ...(path === undefined ? {} : { path }) });

  it("fetches the image at the filled path with the service's key, and hands over a data: URL", async () => {
    const response = await call("poster", { itemId: "good" });
    expect(response.status).toBe(200);
    expect((response.body as { data: string }).data).toBe(`data:image/png;base64,${png(300, 450).toString("base64")}`);
    expect(asked.at(-1)).toEqual({ url: "/items/good/poster?maxWidth=300", key: "media-key-1" });
  });

  it("serves a repeated image from the cache", async () => {
    const before = asked.length;
    expect((await call("poster", { itemId: "good" })).status).toBe(200);
    expect(asked.length).toBe(before);
  });

  it("never sends an id that could reach another endpoint", async () => {
    const before = asked.length;
    for (const itemId of ["../../admin", "a/b", "%2e%2e", "x?y=1"]) {
      expect((await call("poster", { itemId })).status, itemId).toBe(400);
    }
    expect((await call("poster")).status).toBe(400);
    expect((await call("poster", { itemId: "good", other: "x" })).status).toBe(400);
    expect(asked.length).toBe(before);
  });

  it("refuses answers that aren't an accepted image, redirects and oversized images", async () => {
    for (const itemId of ["html", "huge", "big", "moved"]) {
      const response = await call("poster", { itemId });
      expect(response.status, itemId).toBe(502);
      expect(JSON.stringify(response.body)).not.toContain("evil.example");
    }
  });

  it("takes an SVG only for an action that asks for it", async () => {
    expect((await call("drawing")).status).toBe(502);
    const svg = await call("drawingSvg");
    expect(svg.status).toBe(200);
    expect((svg.body as { data: string }).data).toMatch(/^data:image\/svg\+xml;base64,/);
  });

  it("reports how a service answered, with its key, never its body", async () => {
    const ok = (await call("ping", { check: "ok" })).body as { data: Record<string, unknown> };
    expect(ok.data).toMatchObject({ up: true, status: 200 });
    expect(typeof ok.data["ms"]).toBe("number");
    expect(JSON.stringify(ok)).not.toContain("internal detail");
    expect(asked.at(-1)).toEqual({ url: "/health/ok", key: "media-key-1" });
    expect(((await call("ping", { check: "broken" })).body as { data: unknown }).data).toMatchObject({ up: false, status: 503 });
    expect(((await call("ping", { check: "moved" })).body as { data: unknown }).data).toMatchObject({ up: true, status: 302 });
    const endless = await call("ping", { check: "endless" });
    expect((endless.body as { data: unknown }).data).toMatchObject({ up: true, status: 200 });
  });

  it("reports a service that nothing answers for as down, without failing the call", async () => {
    const response = await call("ping", { check: "ok" }, NOWHERE);
    expect(response.status).toBe(200);
    expect((response.body as { data: unknown }).data).toMatchObject({ up: false, status: null, error: "unreachable" });
  });

  it("tests a service that only serves images by an image at its testPath, and refuses anything else there", async () => {
    const pictures = (id: string, testPath: string | undefined, testFormat: string): Record<string, unknown> => ({
      ...artManifest(), id, title: id, actions: [{ name: "poster", service: "media", method: "GET", path: "/items/{itemId}/poster", pathParams: { itemId: { type: "id" } }, fields: [], format: "image" }],
      services: { media: { label: "Media", url: "base", ...(testPath === undefined ? {} : { testPath }), testFormat, secret: { type: "key", header: "X-Api-Key" } } },
    });
    // Saying what the testPath answers with needs a testPath.
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(pictures("nopath", undefined, "image")) })).status).toBe(400);
    for (const [id, path] of [["pictures", "/items/good/poster"], ["fakepictures", "/items/html/poster"]] as const) {
      expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(pictures(id, path, "image")) })).status).toBe(201);
      expect((await admin.put(`/api/admin/widget-packages/${id}`).send({ enabled: true })).status).toBe(204);
    }
    expect((await admin.post("/api/admin/widgets/service-test").send({ type: "pictures", kind: "media", url: origin, secretId: secret.id })).status).toBe(200);
    // A page that says it's an image, but isn't one by its bytes, doesn't pass.
    expect((await admin.post("/api/admin/widgets/service-test").send({ type: "fakepictures", kind: "media", url: origin, secretId: secret.id })).status).toBe(502);
  });
});
