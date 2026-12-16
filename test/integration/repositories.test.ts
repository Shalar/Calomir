/**
 * Purpose: Integration tests for gemstone repositories (@diademwom/repo-client), against a fake repository, on every
 *          database.
 * Responsibilities: Adding needs settings.manage, an https index address and a valid key, and the index must verify;
 *                   widgets and themes install from it (a widget still needs approving) and show as current; buckets
 *                   Calomir doesn't install are ignored; a gemstone that needs a newer Calomir is offered as
 *                   incompatible and refused; a newer index offers an update; a zip that doesn't match its checksum, a
 *                   package that isn't what the index says, a redirect, an expired, rolled-back or re-identified index
 *                   are refused (the last good index is kept); the built-in theme can't be replaced; removing a
 *                   repository leaves its packages installed. Setup lists Rawn, disabled and never contacted; a
 *                   suggested repository is enabled only once its index passes the checks for adding it; a disabled
 *                   repository is never fetched and offers nothing.
 * Dependencies: vitest, node:crypto, fflate, ../support/test-instance, ../support/test-databases, ../support/widget-packages
 */
import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, runSql, testDialect, type FreshDatabase } from "../support/test-databases.js";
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

interface Entry { id: string; version: string; title: string; path: string; sha256: string; size: number; requires?: Record<string, string> }
type Bucket = "widgets" | "themes" | "icons";
const entry = (bucket: Bucket, id: string, version: string, bytes: Uint8Array, path = `${bucket}/${id}/${id}-${version}.zip`): Entry => ({
  id, version, title: `${id} ${version}`, path, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.byteLength,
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
  const requested: string[] = [];
  const repositoryId = "example";

  /** Publishes an index (and its signature) and the zips it lists. */
  const publish = (gemstones: Partial<Record<Bucket, readonly Entry[]>>, zips: Readonly<Record<string, Uint8Array>>, options: { updatedAt?: string; expiresAt?: string; key?: Keys; id?: string } = {}): void => {
    const index = strToU8(JSON.stringify({
      schemaVersion: 1,
      repository: {
        id: options.id ?? repositoryId, name: "Example packages", maintainer: "Example", updatedAt: options.updatedAt ?? new Date().toISOString(),
        expiresAt: options.expiresAt ?? new Date(Date.now() + 30 * 86_400_000).toISOString(),
      },
      gemstones,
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
        requested.push(url);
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

  it("lists Rawn after setup, disabled and never contacted, and removes it like any other", async () => {
    const listed = (await admin.get("/api/admin/repositories").expect(200)).body as unknown[];
    expect(listed).toEqual([{
      id: "rawn", url: "https://diademwom.github.io/Rawn/index.json", name: "Rawn", maintainer: "Shalar", publicKey: "ed25519:O3JxBO31D5sH0OhAZ0HIMmoBA1hJNdskyinAJGiNG8w=",
      enabled: false, updatedAt: null, expiresAt: null, checkedAt: null, lastError: null, widgets: 0, themes: 0,
    }]);
    const refresh = await admin.post("/api/admin/repositories/rawn/refresh").send({});
    expect([refresh.status, (refresh.body as { error: { code: string } }).error.code]).toEqual([409, "repository_disabled"]);
    expect((await admin.post("/api/admin/repositories/rawn/disable").send({})).body).toMatchObject({ enabled: false });
    expect(await available("themes")).toEqual([]);
    expect(requested).toEqual([]);
    expect((await admin.delete("/api/admin/repositories/rawn").send({})).status).toBe(204);
    expect((await admin.get("/api/admin/repositories")).body).toEqual([]);
  });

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
    publish({ widgets: [entry("widgets", "writer", "1.0.0", one)] }, { "widgets/writer/writer-1.0.0.zip": one }, { key: keys() });
    const wrong = await admin.post("/api/admin/repositories").send({ url: INDEX, publicKey: signer.publicKey });
    expect(wrong.status).toBe(502);
    expect((wrong.body as { error: { code: string } }).error.code).toBe("repository_bad_signature");
    files.set(INDEX, 302);
    expect(((await admin.post("/api/admin/repositories").send({ url: INDEX, publicKey: signer.publicKey })).body as { error: { code: string } }).error.code).toBe("repository_redirect");
    expect((await admin.get("/api/admin/repositories")).body).toEqual([]);
  });

  it("adds a repository and installs a widget (still to approve) and a theme from it", async () => {
    const one = widget("1.0.0");
    publish({
      widgets: [entry("widgets", "writer", "1.0.0", one)],
      themes: [entry("themes", "harbor", "1.0.0", themeZip), entry("themes", "calomir", "1.0.0", themeZip), { ...entry("themes", "future", "1.0.0", themeZip), requires: { calomir: "99.0.0" } }],
      icons: [entry("icons", "pack", "1.0.0", one, "icons/pack/pack-1.0.0.json")],
    }, { "widgets/writer/writer-1.0.0.zip": one, "themes/harbor/harbor-1.0.0.zip": themeZip, "themes/calomir/calomir-1.0.0.zip": themeZip, "themes/future/future-1.0.0.zip": themeZip },
    { updatedAt: "2026-01-01T00:00:00Z" });
    const added = await admin.post("/api/admin/repositories").send({ url: INDEX, publicKey: signer.publicKey });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect(added.body).toMatchObject({ id: "example", name: "Example packages", maintainer: "Example", widgets: 1, themes: 3, lastError: null });
    const again = await admin.post("/api/admin/repositories").send({ url: INDEX, publicKey: signer.publicKey });
    expect(again.status).toBe(409);
    expect((again.body as { error: { fields: { path: string; code: string }[] } }).error.fields).toEqual([{ path: "url", code: "duplicate" }]);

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
    expect(themes.find((theme) => theme.id === "future")).toMatchObject({ state: "incompatible", requiresVersion: "99.0.0" });
    expect((await admin.post("/api/admin/repositories/themes/install").send({ repository: repositoryId, id: "calomir" })).status).toBe(409);
    const incompatible = await admin.post("/api/admin/repositories/themes/install").send({ repository: repositoryId, id: "future" });
    expect(incompatible.status).toBe(409);
    expect((incompatible.body as { error: { code: string } }).error.code).toBe("repository_incompatible");
    expect((await admin.post("/api/admin/repositories/themes/install").send({ repository: repositoryId, id: "nothing" })).status).toBe(404);
    expect((await admin.post("/api/admin/repositories/themes/install").send({ repository: "../etc", id: "harbor" })).status).toBe(400);
  });

  it("offers and installs updates: one that asks for nothing new stays approved, one that asks for more needs approving", async () => {
    expect((await admin.put("/api/admin/widget-packages/writer").send({ enabled: true })).status).toBe(204);
    const writer = async (): Promise<unknown> => ((await admin.get("/api/admin/widget-packages")).body as { manifest: { id: string } }[]).find((view) => view.manifest.id === "writer");
    const update = async (version: string, zip: Uint8Array, month: string): Promise<void> => {
      publish({ widgets: [entry("widgets", "writer", version, zip)], themes: [entry("themes", "harbor", "1.0.0", themeZip)] }, { [`widgets/writer/writer-${version}.zip`]: zip }, { updatedAt: `2026-${month}-01T00:00:00Z` });
      expect((await admin.post(`/api/admin/repositories/${repositoryId}/refresh`).send({})).status).toBe(201);
      expect(await available("widgets")).toMatchObject([{ version, state: "update" }]);
      expect((await admin.post("/api/admin/repositories/widgets/install").send({ repository: repositoryId, id: "writer" })).body).toEqual({ version });
    };

    // New wording, the same calls: it keeps its approval.
    await update("1.1.0", zipPackage({ ...writerManifest(), version: "1.1.0", description: "Reworded." }), "02");
    expect(await writer()).toMatchObject({ manifest: { version: "1.1.0" }, needsApproval: false, approvedVersion: "1.1.0" });

    // One more field kept from an answer: the admin approves it first.
    const more = writerManifest() as { actions: Record<string, unknown>[] };
    await update("1.1.1", zipPackage({ ...more, version: "1.1.1", actions: more.actions.map((action) => (action["name"] === "tags" ? { ...action, fields: ["id", "label", "name"] } : action)) }), "02");
    expect(await writer()).toMatchObject({ manifest: { version: "1.1.1" }, needsApproval: true, approvedVersion: "1.1.0" });
  });

  it("refuses a zip that doesn't match the signed index, or holds another package than listed", async () => {
    const three = widget("1.2.0");
    publish({ widgets: [entry("widgets", "writer", "1.2.0", three)], themes: [entry("themes", "harbor", "1.0.1", themeZip)] },
      { "widgets/writer/writer-1.2.0.zip": widget("1.2.1"), "themes/harbor/harbor-1.0.1.zip": themeZip }, { updatedAt: "2026-03-01T00:00:00Z" });
    expect((await admin.post(`/api/admin/repositories/${repositoryId}/refresh`).send({})).status).toBe(201);
    const tampered = await admin.post("/api/admin/repositories/widgets/install").send({ repository: repositoryId, id: "writer" });
    expect((tampered.body as { error: { code: string } }).error.code).toBe("repository_checksum");

    const lying = widget("1.3.0");
    publish({ widgets: [entry("widgets", "writer", "1.2.0", lying)] }, { "widgets/writer/writer-1.2.0.zip": lying }, { updatedAt: "2026-03-02T00:00:00Z" });
    expect((await admin.post(`/api/admin/repositories/${repositoryId}/refresh`).send({})).status).toBe(201);
    expect((await admin.post("/api/admin/repositories/widgets/install").send({ repository: repositoryId, id: "writer" })).status).toBe(400);
  });

  it("refuses an older, expired or re-identified index and keeps the last good one", async () => {
    const code = async (): Promise<string> => ((await admin.post(`/api/admin/repositories/${repositoryId}/refresh`).send({})).body as { error: { code: string } }).error.code;
    publish({}, {}, { updatedAt: "2026-01-15T00:00:00Z" });
    expect(await code()).toBe("repository_rollback");
    publish({}, {}, { updatedAt: "2026-03-03T00:00:00Z", id: "impostor" });
    expect(await code()).toBe("repository_id_changed");
    publish({}, {}, { updatedAt: "2026-04-01T00:00:00Z", expiresAt: "2026-04-02T00:00:00Z" });
    expect(await code()).toBe("repository_expired");
    const [view] = (await admin.get("/api/admin/repositories")).body as { lastError: string; widgets: number; updatedAt: string }[];
    expect(view).toMatchObject({ lastError: "expired", widgets: 1, updatedAt: "2026-03-02T00:00:00.000Z" });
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

  it("enables a suggested repository only once its index passes, then disables and enables it", async () => {
    const suggest = async (id: string, url: string): Promise<void> => {
      await runSql(database.url, `insert into calomir_repository (id, url, public_key, name, enabled, added_at) values ('${id}', '${url}', '${signer.publicKey}', 'Suggested', false, '2026-12-01 00:00:00')`);
    };
    await suggest("suggested", INDEX);
    await suggest("other", `${BASE}other/index.json`);
    const one = widget("1.0.0");
    publish({ widgets: [entry("widgets", "writer", "1.0.0", one)] }, { "widgets/writer/writer-1.0.0.zip": one }, { key: keys(), updatedAt: "2026-05-01T00:00:00Z" });
    requested.length = 0;
    expect(await available("widgets")).toEqual([]);
    const taken = await admin.post("/api/admin/repositories").send({ url: `${BASE}other/index.json`, publicKey: signer.publicKey });
    expect([taken.status, (taken.body as { error: { fields: unknown[] } }).error.fields]).toEqual([409, [{ path: "url", code: "duplicate" }]]);
    expect(requested).toEqual([]);

    const refused = await admin.post("/api/admin/repositories/suggested/enable").send({});
    expect([refused.status, (refused.body as { error: { code: string } }).error.code]).toEqual([502, "repository_bad_signature"]);
    const failed = ((await admin.get("/api/admin/repositories")).body as { id: string; enabled: boolean; lastError: string | null; checkedAt: string | null }[]).find((view) => view.id === "suggested");
    expect(failed).toMatchObject({ enabled: false, lastError: "bad_signature" });
    expect(failed?.checkedAt).not.toBeNull();

    publish({ widgets: [entry("widgets", "writer", "1.0.0", one)] }, { "widgets/writer/writer-1.0.0.zip": one }, { updatedAt: "2026-05-01T00:00:00Z" });
    const enabled = await admin.post("/api/admin/repositories/suggested/enable").send({});
    expect(enabled.status, JSON.stringify(enabled.body)).toBe(201);
    expect(enabled.body).toMatchObject({ id: repositoryId, enabled: true, widgets: 1, lastError: null });
    expect(((await admin.get("/api/admin/repositories")).body as { id: string }[]).map((view) => view.id).sort()).toEqual(["example", "other"]);
    expect(await available("widgets")).toMatchObject([{ id: "writer", state: "update" }]);

    expect((await admin.post(`/api/admin/repositories/${repositoryId}/disable`).send({})).body).toMatchObject({ enabled: false, widgets: 1 });
    requested.length = 0;
    expect(await available("widgets")).toEqual([]);
    const install = await admin.post("/api/admin/repositories/widgets/install").send({ repository: repositoryId, id: "writer" });
    expect([install.status, (install.body as { error: { code: string } }).error.code]).toEqual([409, "repository_disabled"]);
    expect(requested).toEqual([]);

    publish({ widgets: [entry("widgets", "writer", "1.0.0", one)] }, { "widgets/writer/writer-1.0.0.zip": one }, { updatedAt: "2026-04-01T00:00:00Z" });
    const rolledBack = await admin.post(`/api/admin/repositories/${repositoryId}/enable`).send({});
    expect((rolledBack.body as { error: { code: string } }).error.code).toBe("repository_rollback");
    publish({ widgets: [entry("widgets", "writer", "1.0.0", one)] }, { "widgets/writer/writer-1.0.0.zip": one }, { updatedAt: "2026-06-01T00:00:00Z" });
    expect((await admin.post(`/api/admin/repositories/${repositoryId}/enable`).send({})).body).toMatchObject({ enabled: true, lastError: null, updatedAt: "2026-06-01T00:00:00Z" });
    expect((await admin.delete("/api/admin/repositories/other").send({})).status).toBe(204);
    const audit = (await admin.get("/api/admin/audit")).body as { entries?: { action: string }[] } | { action: string }[];
    const actions = (Array.isArray(audit) ? audit : audit.entries ?? []).map((event) => event.action);
    expect(actions).toEqual(expect.arrayContaining(["repository.enable", "repository.disable"]));
  });
});
