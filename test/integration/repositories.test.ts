/**
 * Purpose: Integration tests for package repositories, against a fake repository, on every database.
 * Responsibilities: Adding needs settings.manage, an https index address and a valid key, and the index must verify;
 *                   widgets and themes install from it (a widget still needs approving) and show as current; a newer
 *                   index offers an update; a zip that doesn't match its checksum, a package that isn't what the index
 *                   says, a redirect, an expired or rolled-back index are refused (the last good index is kept); the
 *                   built-in theme can't be replaced; removing a repository leaves its packages installed.
 * Dependencies: vitest, node:crypto, fflate, ../support/test-instance, ../support/test-databases, ../support/widget-packages
 */
import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { writerManifest, zipPackage } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const BASE = "https://repo.example/calomir/";
const INDEX = `${BASE}index.json`;

interface Keys { readonly publicKey: string; readonly privateKey: KeyObject }
function keys(): Keys {
  const pair = generateKeyPairSync("ed25519");
  return { publicKey: `ed25519:${pair.publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64")}`, privateKey: pair.privateKey };
}

interface Entry { kind: "widget" | "theme"; id: string; version: string; title: string; path: string; sha256: string; size: number }
const entry = (kind: Entry["kind"], id: string, version: string, bytes: Uint8Array, path = `${kind}s/${id}/${id}-${version}.zip`): Entry => ({
  kind, id, version, title: `${id} ${version}`, path, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.byteLength,
});

const HARBOR = readFileSync("examples/themes/harbor.theme.json");
const themeZip = zipSync({ "theme.json": new Uint8Array(HARBOR) });
const widget = (version: string): Uint8Array => zipPackage({ ...writerManifest(), version });

describe(`package repositories on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  const signer = keys();
  const files = new Map<string, Uint8Array | number>();
  let repositoryId = "";

  /** Publishes an index (and its signature) and the zips it lists. */
  const publish = (packages: readonly Entry[], zips: Readonly<Record<string, Uint8Array>>, options: { generatedAt?: string; expiresAt?: string; key?: Keys } = {}): void => {
    const index = strToU8(JSON.stringify({
      format: "calomir-repository/1", name: "Example packages", generatedAt: options.generatedAt ?? new Date().toISOString(),
      expiresAt: options.expiresAt ?? new Date(Date.now() + 30 * 86_400_000).toISOString(), packages,
    }));
    files.set(INDEX, index);
    files.set(`${INDEX}.sig`, strToU8(sign(null, index, (options.key ?? signer).privateKey).toString("base64")));
    for (const [path, bytes] of Object.entries(zips)) {
      files.set(`${BASE}${path}`, bytes);
    }
  };

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start({
      repositoryFetch: async (url: string): Promise<Response> => {
        const file = files.get(url);
        if (typeof file === "number") {
          return Promise.resolve(new Response(null, { status: file, headers: { location: "https://elsewhere.example/index.json" } }));
        }
        return Promise.resolve(file === undefined ? new Response("missing", { status: 404 }) : new Response(Buffer.from(file)));
      },
    });
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  const available = async (kind: "widgets" | "themes"): Promise<{ id: string; version: string; state: string; installedVersion: string | null }[]> =>
    (await admin.get(`/api/admin/repositories/${kind}`).expect(200)).body as { id: string; version: string; state: string; installedVersion: string | null }[];

  it("needs settings.manage, an https index address and an Ed25519 key", async () => {
    expect((await instance.agent().get("/api/admin/repositories")).status).toBe(401);
    const http = await admin.post("/api/admin/repositories").send({ url: "http://repo.example/index.json", publicKey: signer.publicKey });
    expect(http.status).toBe(400);
    expect((http.body as { error: { fields: { path: string }[] } }).error.fields.map((field) => field.path)).toEqual(["url"]);
    const key = await admin.post("/api/admin/repositories").send({ url: INDEX, publicKey: "rsa:abc" });
    expect((key.body as { error: { fields: { path: string }[] } }).error.fields.map((field) => field.path)).toEqual(["publicKey"]);
  });

  it("refuses a repository whose index isn't signed with the given key, or that redirects", async () => {
    const one = widget("1.0.0");
    publish([entry("widget", "writer", "1.0.0", one)], { "widgets/writer/writer-1.0.0.zip": one }, { key: keys() });
    const wrong = await admin.post("/api/admin/repositories").send({ url: INDEX, publicKey: signer.publicKey });
    expect(wrong.status).toBe(502);
    expect((wrong.body as { error: { code: string } }).error.code).toBe("repository_bad_signature");
    files.set(INDEX, 302);
    expect(((await admin.post("/api/admin/repositories").send({ url: INDEX, publicKey: signer.publicKey })).body as { error: { code: string } }).error.code).toBe("repository_redirect");
    expect((await admin.get("/api/admin/repositories")).body).toEqual([]);
  });

  it("adds a repository and installs a widget (still to approve) and a theme from it", async () => {
    const one = widget("1.0.0");
    publish([entry("widget", "writer", "1.0.0", one), entry("theme", "harbor", "1.0.0", themeZip), entry("theme", "calomir", "1.0.0", themeZip)],
      { "widgets/writer/writer-1.0.0.zip": one, "themes/harbor/harbor-1.0.0.zip": themeZip, "themes/calomir/calomir-1.0.0.zip": themeZip }, { generatedAt: "2026-01-01T00:00:00Z" });
    const added = await admin.post("/api/admin/repositories").send({ url: INDEX, publicKey: signer.publicKey });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect(added.body).toMatchObject({ name: "Example packages", widgets: 1, themes: 2, lastError: null });
    repositoryId = (added.body as { id: string }).id;
    expect((await admin.post("/api/admin/repositories").send({ url: INDEX, publicKey: signer.publicKey })).status).toBe(409);

    expect(await available("widgets")).toMatchObject([{ id: "writer", version: "1.0.0", state: "install", installedVersion: null }]);
    expect((await admin.post("/api/admin/repositories/widgets/install").send({ repository: repositoryId, id: "writer" })).status).toBe(201);
    const packages = (await admin.get("/api/admin/widget-packages")).body as { manifest: { id: string; version: string }; enabled: boolean; sourceRepo: string | null }[];
    expect(packages.find((view) => view.manifest.id === "writer")).toMatchObject({ enabled: false, sourceRepo: repositoryId, manifest: { version: "1.0.0" } });
    expect(await available("widgets")).toMatchObject([{ state: "current", installedVersion: "1.0.0" }]);

    expect((await admin.post("/api/admin/repositories/themes/install").send({ repository: repositoryId, id: "harbor" })).status).toBe(201);
    expect(((await admin.get("/api/admin/themes")).body as { name: string }[]).map((theme) => theme.name)).toContain("harbor");
    const themes = await available("themes");
    expect(themes.find((theme) => theme.id === "harbor")).toMatchObject({ state: "current", installedVersion: "1.0.0" });
    expect(themes.find((theme) => theme.id === "calomir")).toMatchObject({ state: "builtin" });
    expect((await admin.post("/api/admin/repositories/themes/install").send({ repository: repositoryId, id: "calomir" })).status).toBe(409);
  });

  it("offers and installs an update, which needs approving again", async () => {
    expect((await admin.put("/api/admin/widget-packages/writer").send({ enabled: true })).status).toBe(204);
    const two = widget("1.1.0");
    publish([entry("widget", "writer", "1.1.0", two), entry("theme", "harbor", "1.0.0", themeZip)], { "widgets/writer/writer-1.1.0.zip": two }, { generatedAt: "2026-02-01T00:00:00Z" });
    expect((await admin.post(`/api/admin/repositories/${repositoryId}/refresh`).send({})).status).toBe(201);
    expect(await available("widgets")).toMatchObject([{ version: "1.1.0", state: "update", installedVersion: "1.0.0" }]);
    expect((await admin.post("/api/admin/repositories/widgets/install").send({ repository: repositoryId, id: "writer" })).body).toEqual({ version: "1.1.0" });
    const packages = (await admin.get("/api/admin/widget-packages")).body as { manifest: { id: string; version: string }; needsApproval: boolean }[];
    expect(packages.find((view) => view.manifest.id === "writer")).toMatchObject({ manifest: { version: "1.1.0" }, needsApproval: true });
  });

  it("refuses a zip that doesn't match the signed index, or holds another package than listed", async () => {
    const three = widget("1.2.0");
    publish([entry("widget", "writer", "1.2.0", three), entry("theme", "harbor", "1.0.1", themeZip)],
      { "widgets/writer/writer-1.2.0.zip": widget("1.2.1"), "themes/harbor/harbor-1.0.1.zip": themeZip }, { generatedAt: "2026-03-01T00:00:00Z" });
    expect((await admin.post(`/api/admin/repositories/${repositoryId}/refresh`).send({})).status).toBe(201);
    const tampered = await admin.post("/api/admin/repositories/widgets/install").send({ repository: repositoryId, id: "writer" });
    expect((tampered.body as { error: { code: string } }).error.code).toBe("repository_checksum");

    const lying = widget("1.3.0");
    publish([{ ...entry("widget", "writer", "1.2.0", lying) }], { "widgets/writer/writer-1.2.0.zip": lying }, { generatedAt: "2026-03-02T00:00:00Z" });
    expect((await admin.post(`/api/admin/repositories/${repositoryId}/refresh`).send({})).status).toBe(201);
    expect((await admin.post("/api/admin/repositories/widgets/install").send({ repository: repositoryId, id: "writer" })).status).toBe(400);
  });

  it("refuses an older or expired index and keeps the last good one", async () => {
    publish([], {}, { generatedAt: "2026-01-15T00:00:00Z" });
    const rollback = await admin.post(`/api/admin/repositories/${repositoryId}/refresh`).send({});
    expect((rollback.body as { error: { code: string } }).error.code).toBe("repository_rollback");
    publish([], {}, { generatedAt: "2026-04-01T00:00:00Z", expiresAt: "2026-04-02T00:00:00Z" });
    expect(((await admin.post(`/api/admin/repositories/${repositoryId}/refresh`).send({})).body as { error: { code: string } }).error.code).toBe("repository_expired");
    const [view] = (await admin.get("/api/admin/repositories")).body as { lastError: string; widgets: number; generatedAt: string }[];
    expect(view).toMatchObject({ lastError: "expired", widgets: 1, generatedAt: "2026-03-02T00:00:00.000Z" });
  });

  it("removes a repository and leaves what was installed from it", async () => {
    expect((await admin.delete(`/api/admin/repositories/${repositoryId}`).send({})).status).toBe(204);
    expect((await admin.get("/api/admin/repositories")).body).toEqual([]);
    expect(await available("widgets")).toEqual([]);
    expect(((await admin.get("/api/admin/themes")).body as { name: string }[]).map((theme) => theme.name)).toContain("harbor");
    const audit = (await admin.get("/api/admin/audit")).body as { entries?: { action: string }[] } | { action: string }[];
    const actions = (Array.isArray(audit) ? audit : audit.entries ?? []).map((event) => event.action);
    expect(actions).toEqual(expect.arrayContaining(["repository.add", "repository.remove", "widget.package.install", "theme.install"]));
  });
});
