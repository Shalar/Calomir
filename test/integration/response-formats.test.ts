/**
 * Purpose: Integration tests for the document formats (#30), on every database, through the real call path: a public
 *          RSS feed, a private feed whose secret is its address, an XML API filtered by group, and a metrics page.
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
const KID = { username: "kid", password: "staple kettle orbit" };
const NEWS = "d1111111-1111-4111-8111-111111111111";
const PRIVATE = "d2222222-2222-4222-8222-222222222222";
const MEDIA = "d3333333-3333-4333-8333-333333333333";
const NODE = "d4444444-4444-4444-8444-444444444444";
const PRIVATE_PATH = "/private/s3cret-feed.xml";

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>News</title>
  <item><title>Hello</title><link>https://example.com/1</link><guid>1</guid><pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate><description>&lt;b&gt;Hi&lt;/b&gt;</description></item>
</channel></rss>`;
const MEDIA_XML = `<MediaContainer size="1"><Video title="Cartoon" librarySectionID="2" key="/v/1"/></MediaContainer>`;
const MEDIA_SECTIONS = `<MediaContainer><Directory key="1" title="Movies"/><Directory key="2" title="Kids"/></MediaContainer>`;
const METRICS = `# TYPE node_load1 gauge
node_load1 0.5
node_filesystem_avail_bytes{mountpoint="/"} 100
node_memory_MemFree_bytes 7
`;

function manifest(): Record<string, unknown> {
  return {
    sdk: 1, id: "documents", version: "1.0.0", title: "Documents", description: "Test widget for feeds, XML and metrics.", ui: { entry: "index.html" },
    services: {
      news: { label: "News", url: "base", secret: { type: "template" } },
      privateFeed: { label: "Private feed", secret: { type: "template" } },
      media: { label: "Media", url: "base", secret: { type: "key", header: "X-Token" } },
      node: { label: "Node exporter", url: "base", secret: { type: "template" } },
    },
    settings: [{ type: "services", key: "services", label: "Sources", kinds: ["news", "privateFeed", "media", "node"], min: 1, max: 10 }],
    actions: [
      { name: "news", service: "news", method: "GET", path: "/rss", format: "feed", fields: ["title", "link", "date", "summary"] },
      { name: "privateNews", service: "privateFeed", method: "GET", path: "", format: "feed", fields: ["title"] },
      { name: "sessions", service: "media", method: "GET", path: "/status/sessions", format: "xml", fields: ["MediaContainer.Video.title", "MediaContainer.Video.librarySectionID"],
        filters: [{ name: "tag", label: "Tags", items: "MediaContainer.Video", value: "librarySectionID", options: { action: "sections", items: "MediaContainer.Directory", id: "key", label: "title" }, unset: false }] },
      { name: "sections", service: "media", method: "GET", path: "/library/sections", format: "xml", fields: ["MediaContainer.Directory.key", "MediaContainer.Directory.title"] },
      { name: "hostile", service: "media", method: "GET", path: "/hostile", format: "xml", fields: ["x"] },
      { name: "metrics", service: "node", method: "GET", path: "/metrics", format: "metrics", metrics: ["node_load1", "node_filesystem_*"], fields: ["name", "value", "labels.mountpoint"] },
    ],
  };
}

describe(`feeds, XML and metrics on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let service: Server;
  let origin = "";
  let admin: supertest.Agent;
  let kid: supertest.Agent;
  let family = "";
  let widget = "";
  const asked: { path: string; accept: string | undefined; token: string | undefined }[] = [];

  beforeAll(async () => {
    service = createServer((request, response) => {
      asked.push({ path: request.url ?? "", accept: request.headers.accept, token: request.headers["x-token"] as string | undefined });
      const bodies: Record<string, [string, string]> = {
        "/rss": ["application/rss+xml", RSS], [PRIVATE_PATH]: ["application/rss+xml", RSS.replace("Hello", "Members only")],
        "/status/sessions": ["application/xml", MEDIA_XML], "/library/sections": ["application/xml", MEDIA_SECTIONS],
        "/hostile": ["application/xml", "<?xml version=\"1.0\"?><!DOCTYPE x [<!ENTITY e SYSTEM \"file:///etc/passwd\">]><x>&e;</x>"],
        "/metrics": ["text/plain; version=0.0.4", METRICS],
      };
      const found = bodies[request.url ?? ""];
      response.writeHead(found === undefined ? 404 : 200, { "content-type": found?.[0] ?? "text/plain" }).end(found?.[1] ?? "not found");
    });
    await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${String((service.address() as AddressInfo).port)}`;
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    family = ((await admin.post("/api/admin/groups").send({ key: "family", name: "Family" })).body as { id: string }).id;
    const user = (await admin.post("/api/admin/users").send(KID)).body as { id: string };
    expect((await admin.put(`/api/admin/groups/${family}/members/${user.id}`).send({})).status).toBe(204);
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(manifest()) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/documents").send({ enabled: true })).status).toBe(204);
    // A public site is a template with no fields too: its address is all it holds.
    const newsSite = await testedSecret(admin, { name: "News site", service: "news", credential: { type: "template", address: origin } });
    const nodeSite = await testedSecret(admin, { name: "Node exporter", service: "node", credential: { type: "template", address: origin } });
    const feedSecret = await testedSecret(admin, { name: "Members feed", service: "privatefeed", credential: { type: "template", address: `${origin}${PRIVATE_PATH}` } });
    const mediaKey = await testedSecret(admin, { name: "Media token", service: "media", credential: { type: "key", value: "t0ken" }, allowedOrigins: [origin] });
    const created = await admin.post("/api/admin/widgets").send({ type: "documents", title: "Documents", allowGroups: [family], settings: { services: [
      { id: NEWS, name: "News", kind: "news", url: origin, secretId: newsSite },
      { id: PRIVATE, name: "Members", kind: "privateFeed", url: origin, secretId: feedSecret },
      { id: MEDIA, name: "Media", kind: "media", url: origin, secretId: mediaKey },
      { id: NODE, name: "Node", kind: "node", url: origin, secretId: nodeSite },
    ] } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    widget = (created.body as { id: string }).id;
    kid = instance.agent();
    expect((await kid.post("/api/auth/login").send(KID)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await new Promise<void>((resolve) => { service.close(() => { resolve(); }); });
  });

  const call = (action: string, entry: string): supertest.Test => kid.post(`/api/widgets/${widget}/actions/${action}`).send({ service: entry });

  it("reads an RSS feed into items, keeping only the declared fields", async () => {
    const answer = await call("news", NEWS);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body).toEqual({ data: [{ title: "Hello", link: "https://example.com/1", date: "2026-12-01T10:00:00.000Z", summary: "Hi" }] });
    expect(asked.find((request) => request.path === "/rss")?.accept).toContain("application/rss+xml");
  });

  it("reads a private feed at the address its secret holds, which never reaches the widget", async () => {
    const answer = await call("privateNews", PRIVATE);
    expect(answer.body).toEqual({ data: [{ title: "Members only" }] });
    expect(answer.text).not.toContain("s3cret");
  });

  it("turns XML into JSON, with the filter's list a list even for one element, filtered per group", async () => {
    const sections = (await admin.get(`/api/admin/widgets/${widget}/scopes`)).body as { options: { scope: string; label: string }[] }[];
    expect(sections.flatMap((section) => section.options)).toEqual([{ scope: `${MEDIA}:tag~all`, label: "All", kind: "all" }, { scope: `${MEDIA}:tag:1`, label: "Movies" }, { scope: `${MEDIA}:tag:2`, label: "Kids" }]);
    expect((await call("sessions", MEDIA)).body).toEqual({ data: { MediaContainer: { Video: [] } } });
    expect((await admin.put(`/api/admin/widgets/${widget}/scope-rules`).send({ rules: [{ groupId: family, scope: `${MEDIA}:tag:2` }] })).status).toBe(204);
    expect((await call("sessions", MEDIA)).body).toEqual({ data: { MediaContainer: { Video: [{ title: "Cartoon", librarySectionID: "2" }] } } });
    expect(asked.find((request) => request.path === "/status/sessions")?.token).toBe("t0ken");
  });

  it("refuses XML with a DOCTYPE, never reading what its entities point at", async () => {
    const answer = await call("hostile", MEDIA);
    expect(answer.status).toBe(502);
    expect(answer.text).toContain("DOCTYPE");
    expect(answer.text).not.toContain("root:");
  });

  it("reads a metrics page into the named samples", async () => {
    const answer = await call("metrics", NODE);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body).toEqual({ data: [{ name: "node_load1", value: 0.5, labels: {} }, { name: "node_filesystem_avail_bytes", value: 100, labels: { mountpoint: "/" } }] });
  });
});
