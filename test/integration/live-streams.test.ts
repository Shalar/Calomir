/**
 * Purpose: Integration tests for widgets' live streams and cameras on every database: a fake service pushing
 *          server-sent events and an MJPEG camera, through Calomir, to the people who may see the widget.
 * Responsibilities: Check that Calomir connects with the entry's secret, tells watchers only of changes (not other
 *                   messages), that a call made after a change isn't answered from the cache filled before it, and
 *                   that someone who can't see the widget is told the stream is unavailable and hears nothing.
 * Dependencies: node:http, supertest (types), ../../src/widgets/host/media-frames, ../support/test-instance, ../support/test-databases, ../support/secrets,
 *               ../support/widget-packages
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testedSecret } from "../support/secrets.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { packageBase64, writerManifest } from "../support/widget-packages.js";
import { FrameReader } from "../../src/widgets/host/media-frames.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const KID = { username: "kid", password: "staple kettle orbit" };
const STRANGER = { username: "stranger", password: "velvet kettle orbit" };
const KEY = "live-key-0001";
const ENTRY = "44444444-4444-4444-8444-444444444444";

/** A Sonarr-like service: tags whose label changes with `version`, and an event stream for those who bring the key. */
class FakeLive {
  public version = 0;
  public readonly streams: ServerResponse[] = [];
  public readonly cameras: ServerResponse[] = [];
  private constructor(private readonly server: Server, public readonly url: string) {}

  public static async start(): Promise<FakeLive> {
    const made: { fake?: FakeLive } = {};
    const server = createServer((request: IncomingMessage, response: ServerResponse) => {
      if (request.headers["x-api-key"] !== KEY) {
        response.writeHead(401).end();
      } else if (request.url === "/api/v3/tag") {
        response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify([{ id: 1, label: `t${String(made.fake?.version ?? 0)}` }]));
      } else if (request.url === "/cam") {
        // An MJPEG camera that also slips in a part that isn't an image.
        response.writeHead(200, { "Content-Type": "multipart/x-mixed-replace;boundary=camframe" });
        let count = 0;
        const timer = setInterval(() => {
          count += 1;
          const html = count % 2 === 0;
          const body = html ? Buffer.from("<script>alert(1)</script>") : Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, count)]);
          response.write(Buffer.concat([Buffer.from(`--camframe\r\nContent-Type: ${html ? "text/html" : "image/jpeg"}\r\nContent-Length: ${String(body.length)}\r\n\r\n`), body, Buffer.from("\r\n")]));
        }, 30);
        made.fake?.cameras.push(response);
        response.on("close", () => { clearInterval(timer); });
      } else if (["/video.mp4", "/page.mp4", "/song.mp3", "/page.mp3"].includes(request.url ?? "")) {
        // 1000-byte media files (an MP4, an MP3), or HTML pages called them, with byte ranges.
        const file = request.url === "/video.mp4" ? Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypisom"), Buffer.alloc(988, 7)])
          : request.url === "/song.mp3" ? Buffer.concat([Buffer.from("ID3\u0004\u0000\u0000"), Buffer.alloc(994, 9)])
            : Buffer.from("<!doctype html><script>alert(1)</script>".padEnd(1000, " "));
        const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "");
        if (range === null) {
          response.writeHead(200, { "Content-Type": "text/html", "Content-Length": String(file.length) }).end(file);
        } else {
          const start = range[1] === "" ? file.length - Number(range[2]) : Number(range[1]);
          const end = range[1] !== "" && range[2] !== "" ? Math.min(Number(range[2]), file.length - 1) : file.length - 1;
          response.writeHead(206, { "Content-Type": "text/html", "Content-Range": `bytes ${String(start)}-${String(end)}/${String(file.length)}`, "Content-Length": String(end - start + 1) }).end(file.subarray(start, end + 1));
        }
      } else if (request.url === "/live.mp4" || request.url === "/sneaky.mp4") {
        // A go2rtc-style live stream: ftyp and moov, then a moof and mdat every 20 ms (the sneaky one slips in HTML).
        const box = (type: string, body: Buffer): Buffer => { const header = Buffer.alloc(8); header.writeUInt32BE(8 + body.length, 0); header.write(type, 4, "latin1"); return Buffer.concat([header, body]); };
        response.writeHead(200, { "Content-Type": "video/mp4" });
        response.write(Buffer.concat([box("ftyp", Buffer.from("isom\0\0\0\0")), box("moov", Buffer.alloc(64, 1))]));
        let count = 0;
        const sneaky = request.url === "/sneaky.mp4";
        const timer = setInterval(() => {
          count += 1;
          response.write(sneaky && count === 3 ? Buffer.from("<!doctype html><script>alert(1)</script>") : Buffer.concat([box("moof", Buffer.alloc(32, 2)), box("mdat", Buffer.alloc(256, count))]));
        }, 20);
        response.on("close", () => { clearInterval(timer); });
      } else if (request.url?.startsWith("/hls/") === true) {
        // An HLS stream: a master playlist, a variant with a key, a TS segment, an HTML "segment", and a variant elsewhere.
        const ts = Buffer.alloc(376, 1);
        ts[0] = 0x47;
        ts[188] = 0x47;
        const files: Record<string, [string, Buffer | string]> = {
          "/hls/master.m3u8": ["application/vnd.apple.mpegurl", "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2\nhttps://elsewhere.example/x.m3u8\n"],
          "/hls/v/index.m3u8": ["application/vnd.apple.mpegurl", "#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n#EXTINF:2,\nseg0.ts\n#EXTINF:2,\nbad.ts\n#EXT-X-ENDLIST\n"],
          "/hls/v/key.bin": ["application/octet-stream", Buffer.alloc(16, 3)],
          "/hls/v/seg0.ts": ["video/mp2t", ts],
          "/hls/v/bad.ts": ["video/mp2t", "<!doctype html><script>alert(1)</script>".padEnd(400, " ")],
        };
        const file = files[request.url];
        if (file === undefined) {
          response.writeHead(404).end();
        } else {
          response.writeHead(200, { "Content-Type": file[0] }).end(file[1]);
        }
      } else if (request.url?.startsWith("/art/") === true) {
        // A PNG header with its size (1×1): enough for Calomir's image check.
        const png = Buffer.alloc(33);
        png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
        png.writeUInt32BE(1, 16);
        png.writeUInt32BE(1, 20);
        response.writeHead(200, { "Content-Type": "image/png" }).end(png);
      } else if (request.url === "/snap") {
        response.writeHead(200, { "Content-Type": "image/jpeg" }).end(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16, 9)]));
      } else if (request.url === "/events") {
        response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
        response.write(": hello\n\n");
        made.fake?.streams.push(response);
      } else {
        response.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
    const fake = new FakeLive(server, `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`);
    made.fake = fake;
    return fake;
  }

  public push(event: string): void {
    this.streams.forEach((stream) => { stream.write(`event: ${event}\ndata: {"n":1}\n\n`); });
  }

  public async stop(): Promise<void> {
    this.streams.forEach((stream) => { stream.end(); });
    await new Promise<void>((resolve) => { this.server.close(() => { resolve(); }); });
  }
}

/** Follows an event stream as a newly signed-in viewer, over a real connection: the events so far, as "name data". */
async function follow(base: string, user: { username: string; password: string }, path: string): Promise<{ readonly events: string[]; stop(): void }> {
  const login = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(user) });
  expect(login.status).toBe(200);
  const cookie = login.headers.getSetCookie().map((line) => line.split(";")[0]).join("; ");
  const events: string[] = [];
  const aborter = new AbortController();
  void (async (): Promise<void> => {
    try {
      const response = await fetch(`${base}${path}`, { headers: { Cookie: cookie, Accept: "text/event-stream" }, signal: aborter.signal });
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of response.body ?? []) {
        buffer += decoder.decode(chunk, { stream: true });
        let end = buffer.indexOf("\n\n");
        while (end >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1];
          if (event !== undefined && event !== "ping") {
            events.push(`${event} ${/^data: (.*)$/m.exec(block)?.[1] ?? ""}`);
          }
          end = buffer.indexOf("\n\n");
        }
      }
    } catch {
      // Stopped.
    }
  })();
  return { events, stop: (): void => { aborter.abort(); } };
}

async function until(check: () => boolean, what: string, ms = 5000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) {
      throw new Error(`Timed out waiting for ${what}.`);
    }
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
}

describe(`live streams on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  let kid: supertest.Agent;
  let fake: FakeLive;
  let widget = "";
  /** A real listening server for the streams (the agents talk to the app directly). */
  let server: Server;
  let base = "";

  beforeAll(async () => {
    fake = await FakeLive.start();
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    server = createServer(instance.server.host.requestListener);
    await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    const family = ((await admin.post("/api/admin/groups").send({ key: "family", name: "Family" })).body as { id: string }).id;
    for (const user of [KID, STRANGER]) {
      const created = (await admin.post("/api/admin/users").send(user)).body as { id: string };
      if (user === KID) {
        expect((await admin.put(`/api/admin/groups/${family}/members/${created.id}`).send({})).status).toBe(204);
      }
    }
    kid = instance.agent();
    expect((await kid.post("/api/auth/login").send(KID)).status).toBe(200);

    const writer = writerManifest() as { actions: Record<string, unknown>[] };
    const manifest = {
      ...writer,
      // Tags are cached for a minute: only a change from the stream should make a fresh answer.
      actions: [...writer.actions.map((action) => (action["name"] === "tags" ? { ...action, cacheSeconds: 60 } : action)),
        { name: "cam", service: "sonarr", method: "GET", path: "/cam", fields: [], format: "media", maxFps: 25 },
        { name: "snap", service: "sonarr", method: "GET", path: "/snap", fields: [], format: "media", maxFps: 4 },
        { name: "video", service: "sonarr", method: "GET", path: "/video.mp4", fields: [], format: "media", media: "video" },
        { name: "page", service: "sonarr", method: "GET", path: "/page.mp4", fields: [], format: "media", media: "video" },
        { name: "song", service: "sonarr", method: "GET", path: "/song.mp3", fields: [], format: "media", media: "audio" },
        { name: "pageSong", service: "sonarr", method: "GET", path: "/page.mp3", fields: [], format: "media", media: "audio" },
        { name: "live", service: "sonarr", method: "GET", path: "/live.mp4", fields: [], format: "media", media: "live" },
        { name: "sneaky", service: "sonarr", method: "GET", path: "/sneaky.mp4", fields: [], format: "media", media: "live" },
        { name: "hls", service: "sonarr", method: "GET", path: "/hls/master.m3u8", fields: [], format: "media", media: "hls" },
        { name: "art", service: "sonarr", method: "GET", path: "/art/{id}", pathParams: { id: { type: "id" } }, fields: [], format: "image", scope: { action: "tags", id: "id" } }],
      streams: [{ name: "feed", service: "sonarr", protocol: "events", path: "/events", changes: { field: "event", values: ["changed"] }, refresh: ["tags"], minSeconds: 0.25 }],
    };
    const installed = await admin.post("/api/admin/widget-packages").send({ data: packageBase64(manifest) });
    expect(installed.status, JSON.stringify(installed.body)).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/writer").send({ enabled: true })).status).toBe(204);
    const secret = await testedSecret(admin, { name: "live", service: "sonarr", credential: { type: "key", value: KEY }, allowedOrigins: [fake.url] });
    const created = await admin.post("/api/admin/widgets").send({
      type: "writer", title: "Live", allowGroups: [family],
      settings: { services: [{ id: ENTRY, name: "Sonarr", kind: "sonarr", url: fake.url, secretId: secret }] },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    widget = (created.body as { id: string }).id;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => { server.close(() => { resolve(); }); });
    await instance.stop();
    await database.dispose();
    await fake.stop();
  });

  it("tells a viewer when the service says something changed, and answers afresh", async () => {
    const tags = async (): Promise<string> => ((await kid.post(`/api/widgets/${widget}/actions/tags`).send({ service: ENTRY })).body as { data: { label: string }[] }).data[0]?.label ?? "";
    expect(await tags()).toBe("t0");
    const watching = await follow(base, KID, `/api/widgets/live?s=${widget}:feed:${ENTRY}`);
    await until(() => fake.streams.length === 1, "Calomir to connect with the key");
    fake.version = 1;
    fake.push("progress");
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    expect(watching.events).toEqual([]);
    // Still the cached answer: nothing said it changed.
    expect(await tags()).toBe("t0");
    fake.push("changed");
    await until(() => watching.events.length === 1, "the change");
    expect(watching.events).toEqual([`changed ${JSON.stringify({ widget, stream: "feed", service: ENTRY })}`]);
    expect(await tags()).toBe("t1");
    watching.stop();
  });

  it("shows a camera to whoever has its address: only image frames, from one connection however many watch", async () => {
    const address = ((await kid.post(`/api/widgets/${widget}/actions/cam`).send({ service: ENTRY })).body as { data: string }).data;
    expect(address).toMatch(/^\/api\/widget-media\/v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    const watch = async (path: string): Promise<{ frames: Uint8Array[]; type: string | null; stop(): void }> => {
      const aborter = new AbortController();
      // No cookie: the widget's frame can't send one, so the address is all it takes.
      const response = await fetch(`${base}${path}`, { signal: aborter.signal });
      const frames: Uint8Array[] = [];
      const reader = new FrameReader("calomirframe");
      void (async (): Promise<void> => {
        try {
          for await (const chunk of response.body ?? []) {
            frames.push(...reader.push(chunk));
          }
        } catch {
          // Stopped.
        }
      })();
      return { frames, type: response.headers.get("content-type"), stop: (): void => { aborter.abort(); } };
    };
    const first = await watch(address);
    const second = await watch(address);
    expect(first.type).toBe("multipart/x-mixed-replace; boundary=calomirframe");
    await until(() => first.frames.length >= 3 && second.frames.length >= 3, "frames");
    expect(first.frames.every((frame) => frame[0] === 0xff && frame[1] === 0xd8)).toBe(true);
    expect(fake.cameras.filter((camera) => !camera.writableEnded && !camera.destroyed)).toHaveLength(1);
    first.stop();
    second.stop();

    // A camera that gives single images is asked again and again.
    const snapshots = await watch(((await kid.post(`/api/widgets/${widget}/actions/snap`).send({ service: ENTRY })).body as { data: string }).data);
    await until(() => snapshots.frames.length >= 2, "snapshots");
    snapshots.stop();

    // A changed address, or one asked for by someone who can't see the widget, shows nothing.
    // The address can't be read or changed: one flipped character, and it's nothing.
    // (A character in the middle: the last one can hold padding bits that decoding ignores.)
    const parts = address.split(".");
    const data = parts.at(-1) ?? "";
    const middle = Math.floor(data.length / 2);
    const forged = [...parts.slice(0, -1), `${data.slice(0, middle)}${data[middle] === "A" ? "B" : "A"}${data.slice(middle + 1)}`].join(".");
    expect(Buffer.from(address).toString("latin1")).not.toContain("sonarr");
    expect((await fetch(`${base}${forged}`)).status).toBe(404);
    expect((await fetch(`${base}/api/widget-media/nonsense`)).status).toBe(404);
    const strangerAgent = instance.agent();
    expect((await strangerAgent.post("/api/auth/login").send(STRANGER)).status).toBe(200);
    expect((await strangerAgent.post(`/api/widgets/${widget}/actions/cam`).send({ service: ENTRY })).status).toBe(404);
  });

  it("tells those who review packages this instance's media limits, and nobody else", async () => {
    const limits = await admin.get("/api/admin/widget-packages/media-limits");
    expect(limits.status).toBe(200);
    expect(limits.body).toEqual({ streamsPerViewer: 4, streamsPerWidget: 20, maxMbps: null });
    expect((await kid.get("/api/admin/widget-packages/media-limits")).status).toBe(403);
  });

  it("shows an item-scoped image only for items the viewer's own listing holds", async () => {
    const art = (id: string): supertest.Test => kid.post(`/api/widgets/${widget}/actions/art`).send({ service: ENTRY, path: { id } });
    expect((await art("1")).status).toBe(200);
    expect(((await art("1")).body as { data: string }).data).toMatch(/^data:image\/png;base64,/);
    expect((await art("2")).status).toBe(404);
  });

  it("plays a video file a range at a time, as video only, and refuses what isn't one", async () => {
    const address = ((await kid.post(`/api/widgets/${widget}/actions/video`).send({ service: ENTRY })).body as { data: string }).data;
    // A seek into the middle first: Calomir checks the file's start itself.
    const middle = await fetch(`${base}${address}`, { headers: { Range: "bytes=500-599" } });
    expect(middle.status).toBe(206);
    expect(middle.headers.get("content-type")).toBe("video/mp4");
    expect(middle.headers.get("x-content-type-options")).toBe("nosniff");
    expect(middle.headers.get("content-range")).toBe("bytes 500-599/1000");
    expect(Buffer.from(await middle.arrayBuffer()).equals(Buffer.alloc(100, 7))).toBe(true);
    const whole = await fetch(`${base}${address}`);
    expect(whole.status).toBe(200);
    expect((await whole.arrayBuffer()).byteLength).toBe(1000);
    const page = ((await kid.post(`/api/widgets/${widget}/actions/page`).send({ service: ENTRY })).body as { data: string }).data;
    const refused = await fetch(`${base}${page}`, { headers: { Range: "bytes=0-" } });
    expect(refused.status).toBe(502);
    expect(await refused.text()).not.toContain("<script>");
  });

  it("plays music a range at a time, as audio only, and refuses what isn't", async () => {
    const address = ((await kid.post(`/api/widgets/${widget}/actions/song`).send({ service: ENTRY })).body as { data: string }).data;
    const middle = await fetch(`${base}${address}`, { headers: { Range: "bytes=900-999" } });
    expect(middle.status).toBe(206);
    expect(middle.headers.get("content-type")).toBe("audio/mpeg");
    expect(middle.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await middle.arrayBuffer()).equals(Buffer.alloc(100, 9))).toBe(true);
    const page = ((await kid.post(`/api/widgets/${widget}/actions/pageSong`).send({ service: ENTRY })).body as { data: string }).data;
    const refused = await fetch(`${base}${page}`);
    expect(refused.status).toBe(502);
    expect(await refused.text()).not.toContain("<script>");
  });

  it("relays HLS: playlists rewritten to Calomir's addresses, parts checked, nothing from elsewhere", async () => {
    const address = ((await kid.post(`/api/widgets/${widget}/actions/hls`).send({ service: ENTRY })).body as { data: string }).data;
    const master = await fetch(`${base}${address}`);
    expect(master.headers.get("content-type")).toBe("application/vnd.apple.mpegurl");
    // Widget code never fetches these itself, so they open nothing to other origins.
    expect(master.headers.get("access-control-allow-origin")).toBeNull();
    const variants = (await master.text()).split("\n").filter((line) => line !== "" && !line.startsWith("#"));
    expect(variants).toHaveLength(2);
    expect(variants.every((line) => line.startsWith(`${address}/`))).toBe(true);
    // The variant on a site the secret doesn't allow is never fetched.
    expect((await fetch(`${base}${variants[1] ?? ""}`)).status).toBe(502);
    const media = await (await fetch(`${base}${variants[0] ?? ""}`)).text();
    expect(media).toContain("#EXT-X-KEY:METHOD=AES-128,URI=\"/api/widget-media/");
    const [key, good, bad] = [/URI="([^"]+)"/.exec(media)?.[1] ?? "", ...media.split("\n").filter((line) => line.startsWith("/api/"))];
    const keyAnswer = await fetch(`${base}${key}`);
    expect((await keyAnswer.arrayBuffer()).byteLength).toBe(16);
    const segment = await fetch(`${base}${good ?? ""}`);
    expect(segment.headers.get("content-type")).toBe("video/mp2t");
    expect(segment.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await segment.arrayBuffer()).byteLength).toBe(376);
    const refused = await fetch(`${base}${bad ?? ""}`);
    expect(refused.status).toBe(502);
    expect(await refused.text()).not.toContain("<script>");
    // A part address made up, or moved to another session, is nothing.
    expect((await fetch(`${base}${address}/${Buffer.from(JSON.stringify(["segment", `${fake.url}/hls/v/seg0.ts`])).toString("base64url")}.x`)).status).toBe(404);
  });

  it("relays live fragmented MP4 while it's MP4 boxes, and ends it at the first thing that isn't", async () => {
    const read = async (action: string): Promise<{ status: number; type: string | null; bytes: Buffer }> => {
      const address = ((await kid.post(`/api/widgets/${widget}/actions/${action}`).send({ service: ENTRY })).body as { data: string }).data;
      const aborter = new AbortController();
      const answer = await fetch(`${base}${address}`, { signal: aborter.signal });
      const chunks: Buffer[] = [];
      const stop = setTimeout(() => { aborter.abort(); }, 400);
      try {
        for await (const chunk of answer.body ?? []) {
          chunks.push(Buffer.from(chunk));
        }
      } catch {
        // Stopped.
      }
      clearTimeout(stop);
      return { status: answer.status, type: answer.headers.get("content-type"), bytes: Buffer.concat(chunks) };
    };
    const live = await read("live");
    expect(live.status).toBe(200);
    expect(live.type).toBe("video/mp4");
    expect(live.bytes.toString("latin1", 4, 8)).toBe("ftyp");
    expect(live.bytes.length).toBeGreaterThan(8 + 8 + 64 + 3 * (40 + 264));
    const sneaky = await read("sneaky");
    expect(sneaky.bytes.toString("latin1")).not.toContain("<script>");
    expect(sneaky.bytes.length).toBeLessThan(8 + 8 + 8 + 64 + 3 * (40 + 264));
  });

  it("gives a widget's frame no network at all: media only through its elements", async () => {
    const files = (await admin.get("/api/admin/widget-packages")).body as { manifest: { id: string; version: string } }[];
    const writer = files.find((one) => one.manifest.id === "writer");
    const page = await fetch(`${base}/api/widget-ui/writer/${writer?.manifest.version ?? ""}/index.html`);
    const csp = page.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("webrtc 'block'");
    expect(csp).toContain("media-src 'self' blob:");
  });

  it("stops working when its viewer signs out, though it was theirs", async () => {
    const viewer = instance.agent();
    expect((await viewer.post("/api/auth/login").send(KID)).status).toBe(200);
    const address = ((await viewer.post(`/api/widgets/${widget}/actions/snap`).send({ service: ENTRY })).body as { data: string }).data;
    const before = await fetch(`${base}${address}`);
    expect(before.status).toBe(200);
    await before.body?.cancel();
    expect((await viewer.post("/api/auth/logout").send({})).status).toBeLessThan(300);
    expect((await fetch(`${base}${address}`)).status).toBe(404);
  });

  it("shares one connection, and tells someone who can't see the widget only that it's unavailable", async () => {
    const watching = await follow(base, KID, `/api/widgets/live?s=${widget}:feed:${ENTRY}`);
    const outsider = await follow(base, STRANGER, `/api/widgets/live?s=${widget}:feed:${ENTRY}&s=nonsense`);
    await until(() => outsider.events.length === 2, "the refusals");
    expect(outsider.events.map((event) => event.split(" ")[0])).toEqual(["unavailable", "unavailable"]);
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    fake.push("changed");
    await until(() => watching.events.length === 1, "the change");
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    expect(outsider.events).toHaveLength(2);
    expect(fake.streams.filter((stream) => !stream.writableEnded && !stream.destroyed)).toHaveLength(1);
    watching.stop();
    outsider.stop();
  });
});
