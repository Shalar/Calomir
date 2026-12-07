/**
 * Purpose: Integration tests for talking to download clients the way they expect, on every database.
 * Responsibilities: A fake SABnzbd (key in the query), qBittorrent (form sign-in, SID cookie, sessions that expire,
 *                   "Fails." for a wrong password, form-encoded writes), Transmission (Basic plus the 409 session id
 *                   handshake, JSON-RPC reads by POST), Deluge (JSON sign-in, cookie) and Pi-hole (session id from JSON,
 *                   sent as a header). Checks: one sign-in serves many calls and simultaneous first calls; a 403 signs
 *                   in again once; a refused sign-in waits instead of retrying; passwords are encoded, never spliced;
 *                   changing a secret drops its sessions; keys and passwords never reach a widget.
 * Dependencies: vitest, node:http, ../support/test-instance, ../support/test-databases, ../support/widget-packages, ../support/secrets
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { testedSecret, type SecretDraft } from "../support/secrets.js";
import { packageBase64 } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const QBIT_PASSWORD = "p&a=ss%";
const DELUGE_PASSWORD = "pa\"ss\\";
const ids = { sab: "a1111111-1111-4111-8111-111111111111", qbit: "a2222222-2222-4222-8222-222222222222", qbitAlias: "a3333333-3333-4333-8333-333333333333",
  qbitWrong: "a4444444-4444-4444-8444-444444444444", transmission: "a5555555-5555-4555-8555-555555555555", deluge: "a6666666-6666-4666-8666-666666666666",
  pihole: "a7777777-7777-4777-8777-777777777777", rtorrent: "a8888888-8888-4888-8888-888888888888" };
const XMLRPC_LIST = "<?xml version=\"1.0\"?><methodCall><methodName>d.multicall2</methodName><params><param><value><string></string></value></param><param><value><string>main</string></value></param><param><value><string>d.name=</string></value></param></params></methodCall>";

function downloadsManifest(): Record<string, unknown> {
  const login = (session: unknown): unknown => ({ type: "login", session });
  return {
    sdk: 1, id: "downloads", version: "1.0.0", title: "Downloads", description: "Test widget for download clients.",
    services: {
      sab: { label: "SABnzbd", url: "base", secret: { type: "key", query: "apikey" } },
      qbit: { label: "qBittorrent", url: "base", secret: login({ signIn: { method: "POST", path: "/api/v2/auth/login", form: { username: "{username}", password: "{password}" } }, keep: { from: "cookie", names: ["SID"] } }) },
      transmission: { label: "Transmission", url: "base", secret: login({ keep: { from: "header", name: "X-Transmission-Session-Id" }, handshakeStatus: 409, basic: true }) },
      deluge: { label: "Deluge", url: "base", secret: login({ signIn: { method: "POST", path: "/json", json: { method: "auth.login", params: ["{password}"], id: 1 } }, keep: { from: "cookie", names: ["_session_id"] } }) },
      rtorrent: { label: "rTorrent", url: "base", secret: { type: "login" } },
      pihole: { label: "Pi-hole", url: "base", secret: login({ signIn: { method: "POST", path: "/api/auth", json: { password: "{password}" } }, keep: { from: "json", path: "session.sid", sendAs: "X-FTL-SID" } }) },
    },
    settings: [{ type: "services", key: "services", label: "Clients", kinds: ["sab", "qbit", "transmission", "deluge", "pihole", "rtorrent"], min: 1, max: 10 }],
    actions: [
      { name: "sabQueue", service: "sab", method: "GET", path: "/api", query: { mode: { type: "fixed", value: "queue" }, output: { type: "fixed", value: "json" } }, fields: ["queue.slots.filename"] },
      { name: "qbitTorrents", service: "qbit", method: "GET", path: "/api/v2/torrents/info", fields: ["hash", "name"] },
      { name: "qbitStop", service: "qbit", access: "write", method: "POST", path: "/api/v2/torrents/stop", bodyFormat: "form", body: { hashes: { type: "id" } }, fields: [] },
      { name: "transmissionTorrents", service: "transmission", method: "POST", path: "/transmission/rpc", fields: ["arguments.torrents.name"],
        body: { method: { type: "fixed", value: "torrent-get" }, arguments: { type: "json", value: { fields: ["id", "name"] } } } },
      { name: "delugeTorrents", service: "deluge", method: "POST", path: "/json", fields: ["result.torrents.*.name"],
        body: { method: { type: "fixed", value: "web.update_ui" }, params: { type: "json", value: [["name"], {}] }, id: { type: "json", value: 2 } } },
      { name: "delugePause", service: "deluge", access: "write", method: "POST", path: "/json", fields: ["result"], inputs: { hashes: { type: "ids", max: 10 } },
        body: { method: { type: "fixed", value: "core.pause_torrent" }, params: { type: "json", value: ["{hashes}"] }, id: { type: "json", value: 3 } } },
      { name: "rtorrentList", service: "rtorrent", method: "POST", path: "/RPC2", format: "xml", fields: ["methodResponse.params.param.value.array.data.value.string"], xml: { template: XMLRPC_LIST } },
      { name: "rtorrentPause", service: "rtorrent", access: "write", method: "POST", path: "/RPC2", format: "xml", fields: [], inputs: { hash: { type: "id" } }, headers: { "X-Client": "calomir-test" },
        xml: { template: "<?xml version=\"1.0\"?><methodCall><methodName>d.pause</methodName><params><param><value><string>{hash}</string></value></param></params></methodCall>" } },
      { name: "piholeSummary", service: "pihole", method: "GET", path: "/api/stats/summary", fields: ["queries.total"] },
    ],
    ui: { entry: "index.html" },
  };
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

describe(`download clients on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let clients: Server;
  let origin = "";
  let alias = "";
  let admin: supertest.Agent;
  let widget = "";
  const secrets: Record<string, string> = {};
  const counts = { qbitLogins: 0, qbitWrongLogins: 0, handshakes: 0 };
  const seen: { qbitForms: string[]; qbitStops: string[]; rpcBodies: unknown[]; sabQueries: string[]; delugeLogins: unknown[]; xmlCalls: string[] } = { qbitForms: [], qbitStops: [], rpcBodies: [], sabQueries: [], delugeLogins: [], xmlCalls: [] };
  const qbitSessions = new Set<string>();
  let transmissionToken = "token-1";
  const basic = `Basic ${Buffer.from("me:p:ss").toString("base64")}`;

  /** Each service's address, as the secrets list them (a service's address must be one of its secret's). */
  const addresses = (): string[] => [origin, `${origin}/sab`, `${origin}/qbit`, `${alias}/qbit`, `${origin}/deluge`, `${origin}/pihole`, `${origin}/rtorrent`];

  beforeAll(async () => {
    clients = createServer((request, response) => {
      void (async (): Promise<void> => {
        const url = new URL(request.url ?? "/", "http://x");
        const body = await readBody(request);
        const json = (status: number, value: unknown, headers: Record<string, string | string[]> = {}): void => {
          response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(value));
        };
        if (url.pathname === "/rtorrent/RPC2") {
          if (request.headers.authorization !== `Basic ${Buffer.from("me:rt-pw").toString("base64")}`) {
            response.writeHead(401).end();
            return;
          }
          seen.xmlCalls.push(`${request.headers["content-type"] ?? ""}|${String(request.headers["x-client"] ?? "")}|${body}`);
          response.writeHead(200, { "content-type": "text/xml" }).end("<?xml version=\"1.0\"?><methodResponse><params><param><value><array><data><value><string>Linux ISO</string></value></data></array></value></param></params></methodResponse>");
          return;
        }
        if (url.pathname === "/sab/api") {
          seen.sabQueries.push(url.search);
          if (url.searchParams.get("apikey") === "sab-key") {
            json(200, { queue: { slots: [{ filename: "Show.S01E01", password: "hidden" }] } });
          } else {
            json(403, { error: "API Key Incorrect" });
          }
        } else if (url.pathname === "/qbit/api/v2/auth/login") {
          const form = new URLSearchParams(body);
          seen.qbitForms.push(body);
          if (form.get("username") === "me" && form.get("password") === QBIT_PASSWORD) {
            counts.qbitLogins += 1;
            const sid = `sid${String(counts.qbitLogins)}`;
            qbitSessions.add(sid);
            response.writeHead(200, { "set-cookie": [`SID=${sid}; HttpOnly; SameSite=Strict; path=/`], "content-type": "text/plain" }).end("Ok.");
          } else {
            counts.qbitWrongLogins += 1;
            response.writeHead(200, { "content-type": "text/plain" }).end("Fails.");
          }
        } else if (url.pathname.startsWith("/qbit/api/v2/")) {
          const sid = /SID=([^;]+)/.exec(request.headers.cookie ?? "")?.[1] ?? "";
          if (!qbitSessions.has(sid)) {
            response.writeHead(403).end("Forbidden");
          } else if (url.pathname === "/qbit/api/v2/torrents/info") {
            json(200, [{ hash: "8c2f0a91be", name: "Linux ISO", savePath: "/secret/path" }]);
          } else {
            seen.qbitStops.push(`${request.headers["content-type"] ?? ""}|${body}`);
            response.writeHead(200).end();
          }
        } else if (url.pathname === "/transmission/rpc") {
          if (request.headers.authorization !== basic) {
            response.writeHead(401).end();
          } else if (request.headers["x-transmission-session-id"] !== transmissionToken) {
            counts.handshakes += 1;
            response.writeHead(409, { "X-Transmission-Session-Id": transmissionToken }).end();
          } else {
            seen.rpcBodies.push(JSON.parse(body));
            json(200, { arguments: { torrents: [{ id: 1, name: "Linux ISO" }] }, result: "success" });
          }
        } else if (url.pathname === "/deluge/json") {
          const call = JSON.parse(body) as { method: string; params: unknown[] };
          if (call.method === "auth.login") {
            seen.delugeLogins.push(call.params);
            if (call.params[0] === DELUGE_PASSWORD) {
              json(200, { result: true, error: null, id: 1 }, { "set-cookie": "_session_id=deluge-session; Path=/json" });
            } else {
              json(200, { result: false, error: null, id: 1 });
            }
          } else {
            if ((request.headers.cookie ?? "").includes("_session_id=deluge-session") && call.method === "core.pause_torrent") {
              seen.rpcBodies.push(call);
              json(200, { result: null, error: null, id: 3 });
            } else if ((request.headers.cookie ?? "").includes("_session_id=deluge-session")) {
              json(200, { result: { torrents: { abc: { name: "Linux ISO" } } }, error: null, id: 2 });
            } else {
              json(200, { result: null, error: { message: "Not authenticated", code: 1 }, id: 2 });
            }
          }
        } else if (url.pathname === "/pihole/api/auth") {
          if ((JSON.parse(body) as { password?: string }).password === "pihole-pw") {
            json(200, { session: { valid: true, sid: "sid-ph1" } });
          } else {
            json(401, { session: { valid: false } });
          }
        } else if (url.pathname === "/pihole/api/stats/summary") {
          if (request.headers["x-ftl-sid"] === "sid-ph1") {
            json(200, { queries: { total: 1234, blocked: 56 } });
          } else {
            json(401, {});
          }
        } else {
          response.writeHead(404).end();
        }
      })();
    });
    await new Promise<void>((resolve) => clients.listen(0, "127.0.0.1", resolve));
    const port = String((clients.address() as AddressInfo).port);
    origin = `http://127.0.0.1:${port}`;
    alias = `http://localhost:${port}`;
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(downloadsManifest()) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/downloads").send({ enabled: true })).status).toBe(204);
    const add = async (name: string, service: string, testAt: string, credential: SecretDraft["credential"]): Promise<void> => {
      secrets[name] = await testedSecret(admin, { name, service, credential, allowedOrigins: addresses(), testAt });
    };
    await add("sab", "sab", `${origin}/sab`, { type: "key", value: "sab-key" });
    await add("qbit", "qbit", `${origin}/qbit`, { type: "login", username: "me", password: QBIT_PASSWORD });
    // A wrong password can't pass a test, so it's saved right and then changed (edits need no test).
    await add("qbitWrong", "qbit", `${origin}/qbit`, { type: "login", username: "me", password: QBIT_PASSWORD });
    expect((await admin.put(`/api/admin/secrets/${secrets["qbitWrong"] ?? ""}`).send({ type: "login", name: "qbitWrong", description: "", allowedOrigins: addresses(), credential: { type: "login", username: "me", password: "wrong" } })).status).toBe(204);
    await add("transmission", "transmission", origin, { type: "login", username: "me", password: "p:ss" });
    await add("deluge", "deluge", `${origin}/deluge`, { type: "login", username: "unused", password: DELUGE_PASSWORD });
    await add("rtorrent", "rtorrent", `${origin}/rtorrent`, { type: "login", username: "me", password: "rt-pw" });
    await add("pihole", "pihole", `${origin}/pihole`, { type: "login", username: "unused", password: "pihole-pw" });
    // The tests above signed in; the counts below are about the widget's own calls.
    Object.assign(counts, { qbitLogins: 0, qbitWrongLogins: 0, handshakes: 0 });
    const administrators = ((await admin.get("/api/admin/groups")).body as { id: string; key: string | null }[]).find((group) => group.key === "administrators")?.id ?? "";
    const entry = (id: string, kind: string, url: string, secret: string): Record<string, string> => ({ id, name: kind, kind, url, secretId: secrets[secret] ?? "" });
    const created = await admin.post("/api/admin/widgets").send({
      type: "downloads", title: "Downloads", allowGroups: [administrators], writeGroups: [administrators], settings: { services: [
        entry(ids.sab, "sab", `${origin}/sab`, "sab"), entry(ids.qbit, "qbit", `${origin}/qbit`, "qbit"), entry(ids.qbitAlias, "qbit", `${alias}/qbit`, "qbit"),
        entry(ids.qbitWrong, "qbit", `${origin}/qbit`, "qbitWrong"), entry(ids.transmission, "transmission", origin, "transmission"),
        entry(ids.deluge, "deluge", `${origin}/deluge`, "deluge"), entry(ids.pihole, "pihole", `${origin}/pihole`, "pihole"),
        entry(ids.rtorrent, "rtorrent", `${origin}/rtorrent`, "rtorrent"),
      ] },
    });
    expect(created.status).toBe(201);
    widget = (created.body as { id: string }).id;
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await new Promise<void>((resolve) => { clients.close(() => { resolve(); }); });
  });

  const call = (action: string, service: string, body?: Record<string, unknown>): supertest.Test =>
    admin.post(`/api/widgets/${widget}/actions/${action}`).send({ service, ...(body === undefined ? {} : { body }) });

  it("puts SABnzbd's key in the query, and keeps it from the widget", async () => {
    const response = await call("sabQueue", ids.sab);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { queue: { slots: [{ filename: "Show.S01E01" }] } } });
    expect(seen.sabQueries.at(-1)).toBe("?mode=queue&output=json&apikey=sab-key");
    expect(JSON.stringify(response.body)).not.toContain("sab-key");
  });

  it("signs in to qBittorrent once, with a form-encoded password, and reuses the session", async () => {
    expect((await call("qbitTorrents", ids.qbit)).body).toEqual({ data: [{ hash: "8c2f0a91be", name: "Linux ISO" }] });
    expect((await call("qbitTorrents", ids.qbit)).status).toBe(200);
    expect(counts.qbitLogins).toBe(1);
    expect(new URLSearchParams(seen.qbitForms.at(-1)).get("password")).toBe(QBIT_PASSWORD);
  });

  it("signs in again once when the session has expired", async () => {
    qbitSessions.clear();
    expect((await call("qbitTorrents", ids.qbit)).status).toBe(200);
    expect(counts.qbitLogins).toBe(2);
  });

  it("shares one sign-in among simultaneous first calls", async () => {
    const before = counts.qbitLogins;
    const responses = await Promise.all([1, 2, 3, 4].map(async () => call("qbitTorrents", ids.qbitAlias)));
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200]);
    expect(counts.qbitLogins).toBe(before + 1);
  });

  it("sends a write as a form, with the session and an id from the widget", async () => {
    expect((await call("qbitStop", ids.qbit, { hashes: "8c2f0a91be" })).status).toBe(200);
    expect(seen.qbitStops.at(-1)).toBe("application/x-www-form-urlencoded|hashes=8c2f0a91be");
    expect((await call("qbitStop", ids.qbit, { hashes: "all|x" })).status).toBe(400);
  });

  it("reports a refused sign-in without the answer, and waits instead of trying again at once", async () => {
    const first = await call("qbitTorrents", ids.qbitWrong);
    expect(first.status).toBe(502);
    expect(JSON.stringify(first.body)).toContain("refused the sign-in");
    expect(JSON.stringify(first.body)).not.toContain("Fails.");
    const second = await call("qbitTorrents", ids.qbitWrong);
    expect(second.status).toBe(502);
    expect(JSON.stringify(second.body)).toContain("tries again after a minute");
    expect(counts.qbitWrongLogins).toBe(1);
  });

  it("answers Transmission's handshake with Basic and the session id, and follows a new id", async () => {
    expect((await call("transmissionTorrents", ids.transmission)).body).toEqual({ data: { arguments: { torrents: [{ name: "Linux ISO" }] } } });
    expect(counts.handshakes).toBe(1);
    expect(seen.rpcBodies.at(-1)).toEqual({ method: "torrent-get", arguments: { fields: ["id", "name"] } });
    expect((await call("transmissionTorrents", ids.transmission)).status).toBe(200);
    expect(counts.handshakes).toBe(1);
    transmissionToken = "token-2";
    expect((await call("transmissionTorrents", ids.transmission)).status).toBe(200);
    expect(counts.handshakes).toBe(2);
  });

  it("signs in to Deluge with its password JSON-escaped, then uses the cookie", async () => {
    expect((await call("delugeTorrents", ids.deluge)).body).toEqual({ data: { result: { torrents: { abc: { name: "Linux ISO" } } } } });
    expect(seen.delugeLogins.at(-1)).toEqual([DELUGE_PASSWORD]);
  });

  it("puts the widget's ids inside Deluge's JSON-RPC call, checked, and nothing else", async () => {
    expect((await call("delugePause", ids.deluge, { hashes: ["abc", "def"] })).status).toBe(200);
    expect(seen.rpcBodies.at(-1)).toEqual({ method: "core.pause_torrent", params: [["abc", "def"]], id: 3 });
    expect((await call("delugePause", ids.deluge, { hashes: ["abc\"]"] })).status).toBe(400);
    expect((await call("delugePause", ids.deluge, { hashes: ["abc"], method: "core.remove_torrent" })).status).toBe(400);
    expect((await call("delugePause", ids.deluge, {})).status).toBe(400);
  });

  it("calls rTorrent over XML-RPC, with the widget's id escaped into the manifest's XML and the fixed header", async () => {
    expect((await call("rtorrentList", ids.rtorrent)).body).toEqual({ data: { methodResponse: { params: { param: { value: { array: { data: { value: { string: "Linux ISO" } } } } } } } } });
    expect(seen.xmlCalls.at(-1)).toBe(`text/xml||${XMLRPC_LIST}`);
    expect((await call("rtorrentPause", ids.rtorrent, { hash: "ABC123" })).status).toBe(200);
    expect(seen.xmlCalls.at(-1)).toContain("text/xml|calomir-test|");
    expect(seen.xmlCalls.at(-1)).toContain("<methodName>d.pause</methodName><params><param><value><string>ABC123</string>");
    expect((await call("rtorrentPause", ids.rtorrent, { hash: "</string>" })).status).toBe(400);
    expect((await call("rtorrentPause", ids.rtorrent, { hash: "a", methodName: "d.erase" })).status).toBe(400);
  });

  it("takes Pi-hole's session id from its JSON answer and sends it as a header", async () => {
    expect((await call("piholeSummary", ids.pihole)).body).toEqual({ data: { queries: { total: 1234 } } });
  });

  it("drops a secret's sessions when the secret changes", async () => {
    const before = counts.qbitLogins;
    expect((await admin.put(`/api/admin/secrets/${secrets["qbit"] ?? ""}`).send({ type: "login", name: "qbit", description: "", allowedOrigins: addresses(), credential: { type: "login", username: "me", password: QBIT_PASSWORD } })).status).toBe(204);
    expect((await call("qbitTorrents", ids.qbit)).status).toBe(200);
    expect(counts.qbitLogins).toBe(before + 1);
  });
});
