/**
 * Purpose: Integration tests for theme bundles (a .zip with theme.json and a backdrop or icon), on every database.
 * Responsibilities: A bundle is checked and installed with its images (an icon becomes the header logo per mode), which are served from Calomir with sandboxing
 *                   headers and an ETag and survive a restart; a hostile archive is refused and stores nothing; a
 *                   theme that drops its image or is removed takes the image with it; themes may leave out the new
 *                   backdrop and icon tokens, but not the ones every theme always had; the theme builder can read any
 *                   theme's values.
 * Dependencies: fflate (to build bundles), supertest, ../support/test-instance, ../support/test-databases,
 *               examples/themes/harbor.theme.json
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync, type Zippable } from "fflate";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const HARBOR_TEXT = readFileSync("examples/themes/harbor.theme.json", "utf8");
const BACKDROP = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#123456"/></svg>';

interface ThemeDocument {
  sets: { base: { sources: Record<string, unknown>[] } };
}

/** Harbor, tiled with its backdrop image (and nothing else new: the gradient comes from the base). */
function withBackdrop(): ThemeDocument {
  const document = JSON.parse(HARBOR_TEXT) as ThemeDocument;
  document.sets.base.sources.push({
    backdrop: {
      image: { $type: "string", $value: "backdrop" },
      layout: { $type: "string", $value: "tile" },
      "tile-size": { $type: "dimension", $value: { value: 32, unit: "px" } },
    },
  });
  return document;
}

function bundle(files: Zippable): string {
  return Buffer.from(zipSync(files)).toString("base64");
}

describe(`theme bundles on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  const webRoot = mkdtempSync(join(tmpdir(), "calomir-web-"));
  writeFileSync(join(webRoot, "index.html"), '<!doctype html><html lang="en"><head><title>Calomir</title></head><body></body></html>');
  const IMAGE = "/api/themes/images/theme-tiles-backdrop";

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start({ webRoot });
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("checks and installs a bundle with its backdrop, served from Calomir", async () => {
    const data = bundle({ "theme.json": strToU8(JSON.stringify(withBackdrop())), "backdrop.svg": strToU8(BACKDROP) });
    expect((await instance.agent().post("/api/admin/themes/bundle/check").send({ name: "tiles", data })).status).toBe(401);
    const check = await admin.post("/api/admin/themes/bundle/check").send({ name: "tiles", data });
    expect(check.status).toBe(200);
    expect(check.body).toMatchObject({ ok: true, modes: ["dark", "light"] });
    expect((await instance.agent().get(IMAGE)).status).toBe(404); // checking stores nothing

    const installed = await admin.post("/api/admin/themes/bundle").send({ name: "tiles", data });
    expect(installed.status, JSON.stringify(installed.body)).toBe(201);
    const css = (await instance.agent().get("/api/themes/tiles/css")).text;
    expect(css).toContain(`url("${IMAGE}")`);
    expect(css).toContain("--backdrop-repeat: repeat");

    const image = await instance.agent().get(IMAGE);
    expect(image.status).toBe(200);
    expect(image.headers["content-type"]).toContain("image/svg+xml");
    expect(image.headers["content-security-policy"]).toBeDefined();
    expect(image.headers["x-content-type-options"]).toBe("nosniff");
    const etag = image.headers["etag"];
    expect((await instance.agent().get(IMAGE).set("If-None-Match", String(etag))).status).toBe(304);
    const audit = (await admin.get("/api/admin/audit")).body as { action: string; target: string | null; details: Record<string, unknown> | null }[];
    expect(audit.find((entry) => entry.action === "theme.install" && entry.target === "tiles")?.details).toMatchObject({ bundle: true });
  });

  it("keeps the theme and its image across a restart", async () => {
    await instance.stop(true);
    instance = await TestInstance.start({ dataDir: instance.dataDir, webRoot });
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    expect((await instance.agent().get("/api/themes/tiles/css")).text).toContain(`url("${IMAGE}")`);
    expect((await instance.agent().get(IMAGE)).status).toBe(200);
  });

  it("refuses hostile or incomplete bundles and stores nothing", async () => {
    const theme = strToU8(JSON.stringify(withBackdrop()));
    const cases: { readonly label: string; readonly files: Zippable }[] = [
      { label: "an extra file", files: { "theme.json": theme, "backdrop.svg": strToU8(BACKDROP), "run.js": strToU8("alert(1)") } },
      { label: "a folder", files: { "theme.json": theme, "nested/backdrop.svg": strToU8(BACKDROP) } },
      { label: "an image with a script", files: { "theme.json": theme, "backdrop.svg": strToU8('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') } },
      { label: "a missing image", files: { "theme.json": theme } },
      { label: "an unused image", files: { "theme.json": strToU8(HARBOR_TEXT), "backdrop.svg": strToU8(BACKDROP) } },
    ];
    for (const { label, files } of cases) {
      const data = bundle(files);
      const check = (await admin.post("/api/admin/themes/bundle/check").send({ name: "hostile", data })).body as { ok: boolean; errors: unknown[] };
      expect(check.ok, label).toBe(false);
      expect(check.errors.length, label).toBeGreaterThan(0);
      expect((await admin.post("/api/admin/themes/bundle").send({ name: "hostile", data })).status, label).toBe(400);
    }
    expect((await admin.post("/api/admin/themes/bundle").send({ name: "hostile", data: Buffer.from("not a zip").toString("base64") })).status).toBe(400);
    expect((await instance.agent().get("/api/themes/images/theme-hostile-backdrop")).status).toBe(404);
    const names = ((await admin.get("/api/admin/themes")).body as { name: string }[]).map((theme) => theme.name);
    expect(names).not.toContain("hostile");
  });

  it("lets themes leave out the backdrop and icon, but nothing every theme always had", async () => {
    const partial = JSON.parse(HARBOR_TEXT) as { sets: { base: { sources: { color: Record<string, unknown> }[] } } };
    delete partial.sets.base.sources[0]?.color["accent"];
    const refused = (await admin.post("/api/admin/themes/check").send({ name: "partial", document: partial })).body as { ok: boolean; errors: { tokenPath?: string }[] };
    expect(refused.ok).toBe(false);
    expect(refused.errors.some((error) => error.tokenPath === "color.accent")).toBe(true);
    // The base's gradient follows each theme's own background, per mode.
    const css = (await instance.agent().get("/api/themes/calomir/css")).text;
    expect(css).toMatch(/--backdrop-gradient: linear-gradient\(180deg, rgb\(30 27 58\) 0%, rgb\(30 27 58\) 100%\)/);
    expect(css).toMatch(/--backdrop-gradient: linear-gradient\(180deg, rgb\(229 229 229\) 0%, rgb\(229 229 229\) 100%\)/);
    // The hidden base can't be chosen, installed over or shown.
    expect((await admin.post("/api/admin/themes").send({ name: "calomir-base", document: JSON.parse(HARBOR_TEXT) as unknown })).status).toBe(409);
    expect(((await admin.get("/api/appearance")).body as { themes: { name: string }[] }).themes.map((theme) => theme.name)).not.toContain("calomir-base");
    expect((await admin.put("/api/me/appearance").send({ theme: "calomir-base", mode: null })).status).toBe(400);
  });

  it("gives a theme's icon to the header logo per mode", async () => {
    const document = JSON.parse(HARBOR_TEXT) as {
      sets: { base: { sources: Record<string, unknown>[] } };
      modifiers: { mode: { contexts: { light: { brand: Record<string, unknown> }[] } } };
    };
    document.sets.base.sources.push({ brand: { icon: { $type: "string", $value: "icon" } } });
    const light = document.modifiers.mode.contexts.light[0];
    if (light !== undefined) {
      light.brand["icon"] = { $type: "string", $value: "none" };
    }
    const data = bundle({ "theme.json": strToU8(JSON.stringify(document)), "icon.svg": strToU8(BACKDROP) });
    expect((await admin.post("/api/admin/themes/bundle").send({ name: "badge", data })).status).toBe(201);
    const view = (await instance.agent().get("/api/appearance")).body as { themes: { name: string; icons: Record<string, string | null> }[] };
    expect(view.themes.find((theme) => theme.name === "badge")?.icons).toEqual({ dark: "/api/themes/images/theme-badge-icon", light: null });
    expect(view.themes.find((theme) => theme.name === "calomir")?.icons).toEqual({ dark: null, light: null });
    expect((await instance.agent().get("/api/themes/images/theme-badge-icon")).status).toBe(200);
  });

  it("gives each mode its own icon and backdrop files", async () => {
    const document = JSON.parse(HARBOR_TEXT) as {
      sets: { base: { sources: Record<string, unknown>[] } };
      modifiers: { mode: { contexts: { light: { brand: Record<string, unknown> }[] } } };
    };
    document.sets.base.sources.push({
      brand: { icon: { $type: "string", $value: "icon-dark" } },
      backdrop: { image: { $type: "string", $value: "backdrop-dark" } },
    });
    const light = document.modifiers.mode.contexts.light[0];
    if (light !== undefined) {
      light.brand["icon"] = { $type: "string", $value: "icon-light" };
    }
    const data = bundle({
      "theme.json": strToU8(JSON.stringify(document)),
      "icon-dark.svg": strToU8(BACKDROP),
      "icon-light.svg": strToU8(BACKDROP.replace("#123456", "#abcdef")),
      "backdrop-dark.svg": strToU8(BACKDROP),
    });
    const installed = await admin.post("/api/admin/themes/bundle").send({ name: "duo", data });
    expect(installed.status, JSON.stringify(installed.body)).toBe(201);
    const view = (await instance.agent().get("/api/appearance")).body as { themes: { name: string; icons: Record<string, string | null> }[] };
    expect(view.themes.find((theme) => theme.name === "duo")?.icons).toEqual({ dark: "/api/themes/images/theme-duo-icon-dark", light: "/api/themes/images/theme-duo-icon-light" });
    const dark = await instance.agent().get("/api/themes/images/theme-duo-icon-dark");
    const lightIcon = await instance.agent().get("/api/themes/images/theme-duo-icon-light");
    expect([dark.status, lightIcon.status]).toEqual([200, 200]);
    expect(dark.headers["etag"]).not.toBe(lightIcon.headers["etag"]);
    // The dark backdrop is used in every mode the theme doesn't override: here both, since light doesn't change it.
    expect((await instance.agent().get("/api/themes/duo/css")).text).toContain('url("/api/themes/images/theme-duo-backdrop-dark")');
    expect((await admin.delete("/api/admin/themes/duo").send({})).status).toBe(204);
    expect((await instance.agent().get("/api/themes/images/theme-duo-icon-light")).status).toBe(404);
  });

  it("reads any theme's values for the theme builder, appearance.manage only", async () => {
    expect((await instance.agent().get("/api/admin/themes/calomir/values")).status).toBe(401);
    const builtin = (await admin.get("/api/admin/themes/calomir/values")).body as { displayName: string; modes: string[]; values: Record<string, Record<string, unknown>>; images: Record<string, string> };
    expect(builtin).toMatchObject({ displayName: "Calomir", modes: ["dark", "light"], images: {} });
    expect(builtin.values["dark"]?.["color.background"]).toBe("#1e1b3a");
    expect(builtin.values["light"]?.["radius.card"]).toEqual({ value: 8, unit: "px" });
    expect(builtin.values["dark"]?.["brand.icon"]).toBe("none");
    expect((await admin.get("/api/admin/themes/badge/values")).body).toMatchObject({ images: { icon: "/api/themes/images/theme-badge-icon" }, values: { dark: { "brand.icon": "icon" }, light: { "brand.icon": "none" } } });
    expect((await admin.get("/api/admin/themes/missing/values")).status).toBe(404);
    expect((await admin.get("/api/admin/themes/calomir-base/values")).status).toBe(404);
    expect((await admin.get("/api/admin/themes/Bad%20Name/values")).status).toBe(404);
  });

  it("drops the image when the theme no longer uses it, and when the theme is removed", async () => {
    expect((await admin.post("/api/admin/themes").send({ name: "tiles", document: JSON.parse(HARBOR_TEXT) as unknown })).status).toBe(201);
    expect((await instance.agent().get(IMAGE)).status).toBe(404);
    expect((await instance.agent().get("/api/themes/tiles/css")).text).not.toContain(IMAGE);

    const data = bundle({ "theme.json": strToU8(JSON.stringify(withBackdrop())), "backdrop.svg": strToU8(BACKDROP) });
    expect((await admin.post("/api/admin/themes/bundle").send({ name: "tiles", data })).status).toBe(201);
    expect((await instance.agent().get(IMAGE)).status).toBe(200);
    expect((await admin.delete("/api/admin/themes/tiles").send({})).status).toBe(204);
    expect((await instance.agent().get(IMAGE)).status).toBe(404);
  });
});
