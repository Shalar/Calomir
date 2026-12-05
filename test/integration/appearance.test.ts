/**
 * Purpose: Integration tests for themes, branding and each user's appearance choice, on every database.
 * Responsibilities: Only appearance.manage can install, replace and remove themes and change branding; bad or
 *                   low-contrast themes are refused with explanations; the built-in theme is protected; a user's
 *                   choice is saved, served as CSS and rendered into the page before first paint; installed themes
 *                   survive a restart; removing a theme sends its users back to the default.
 * Dependencies: supertest, ../support/test-instance, ../support/test-databases, examples/themes/harbor.theme.json
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const USER = { username: "reader", password: "staple kettle orbit" };
const HARBOR: unknown = JSON.parse(readFileSync("examples/themes/harbor.theme.json", "utf8"));

interface View {
  instanceName: string;
  logo: string | null;
  defaultTheme: string;
  themes: { name: string; builtin: boolean; modes: string[] }[];
  preference: { theme: string | null; mode: string | null; card: string | null; cardOpacity: number | null } | null;
  effective: { theme: string; mode: string; card: string; cardOpacity: number | null };
}

/** The theme's own cards (no card choice of one's own). */
const THEME_CARDS = { card: "theme", cardOpacity: null } as const;
const NO_CARD_CHOICE = { card: null, cardOpacity: null } as const;

/** Harbor with its primary text made almost the colour of its background. */
function unreadable(): unknown {
  const copy = JSON.parse(JSON.stringify(HARBOR)) as { sets: { base: { sources: { color: Record<string, { $value: unknown }> }[] } } };
  const color = copy.sets.base.sources[0]?.color;
  if (color?.["text-primary"] !== undefined && color["background"] !== undefined) {
    color["text-primary"].$value = color["background"].$value;
  }
  return copy;
}

describe(`themes and branding on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  let user: supertest.Agent;
  const webRoot = mkdtempSync(join(tmpdir(), "calomir-web-"));
  writeFileSync(join(webRoot, "index.html"), '<!doctype html><html lang="en"><head><title>Calomir</title></head><body></body></html>');

  const start = async (): Promise<void> => {
    instance = await TestInstance.start({ dataDir: instance.dataDir, webRoot });
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    user = instance.agent();
    expect((await user.post("/api/auth/login").send(USER)).status).toBe(200);
  };

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start({ webRoot });
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    expect((await admin.post("/api/admin/users").send(USER)).status).toBe(201);
    user = instance.agent();
    expect((await user.post("/api/auth/login").send(USER)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("starts with the built-in theme and the Calomir name, for guests too", async () => {
    const view = (await instance.agent().get("/api/appearance")).body as View;
    expect(view).toMatchObject({ instanceName: "Calomir", logo: null, defaultTheme: "calomir", preference: null, effective: { theme: "calomir", mode: "dark" } });
    expect(view.themes).toEqual([expect.objectContaining({ name: "calomir", builtin: true, modes: ["dark", "light"] })]);
    const page = await instance.agent().get("/");
    expect(page.text).toContain('data-theme="calomir" data-mode="dark"');
  });

  it("refuses theme and branding changes without appearance.manage", async () => {
    expect((await user.post("/api/admin/themes").send({ name: "harbor", document: HARBOR })).status).toBe(403);
    expect((await user.put("/api/admin/appearance").send({ instanceName: "Mine", logo: null, defaultTheme: "calomir", defaultMode: "dark", defaultLanguage: "en" })).status).toBe(403);
    expect((await instance.agent().post("/api/admin/themes/check").send({ name: "harbor", document: HARBOR })).status).toBe(401);
  });

  it("explains why a theme is refused and stores nothing", async () => {
    const low = await admin.post("/api/admin/themes/check").send({ name: "murky", document: unreadable() });
    expect(low.status).toBe(200);
    const check = low.body as { ok: boolean; errors: { message: string }[] };
    expect(check.ok).toBe(false);
    expect(check.errors.map((error) => error.message).join(" ")).toMatch(/contrast/i);
    expect((await admin.post("/api/admin/themes").send({ name: "murky", document: unreadable() })).status).toBe(400);
    expect((await admin.post("/api/admin/themes").send({ name: "broken", document: { color: { $type: "color" } } })).status).toBe(400);
    expect((await admin.post("/api/admin/themes").send({ name: "Bad Name", document: HARBOR })).status).toBe(400);
    expect((await admin.post("/api/admin/themes").send({ name: "calomir", document: HARBOR })).status).toBe(409);
    expect(((await admin.get("/api/admin/themes")).body as unknown[]).length).toBe(1);
  });

  it("previews and installs a theme, audited", async () => {
    const check = (await admin.post("/api/admin/themes/check").send({ name: "harbor", document: HARBOR })).body as { ok: boolean; modes: string[]; previewCss: string };
    expect(check).toMatchObject({ ok: true, modes: ["dark", "light"] });
    expect(check.previewCss).toContain('[data-theme-preview="harbor"][data-mode="light"]');
    const installed = await admin.post("/api/admin/themes").send({ name: "harbor", document: HARBOR });
    expect(installed.status).toBe(201);
    const audit = (await admin.get("/api/admin/audit")).body as { action: string; target: string | null }[];
    expect(audit.some((entry) => entry.action === "theme.install" && entry.target === "harbor")).toBe(true);
    const css = await instance.agent().get("/api/themes/harbor/css");
    expect(css.headers["content-type"]).toContain("text/css");
    expect(css.text).toContain('[data-theme="harbor"][data-mode="system"]');
    expect(css.text).toContain("@media (prefers-color-scheme: light)");
    expect((await instance.agent().get("/api/themes/nothing-here/css")).text).toContain('[data-theme="calomir"]');
  });

  it("saves a user's own choice and renders it into the page", async () => {
    expect((await user.put("/api/me/appearance").send({ theme: "nope", mode: null })).status).toBe(400);
    expect((await instance.agent().put("/api/me/appearance").send({ theme: "harbor", mode: "light" })).status).toBe(401);
    const chosen = await user.put("/api/me/appearance").send({ theme: "harbor", mode: "light" });
    expect(chosen.status).toBe(200);
    expect((chosen.body as View).effective).toEqual({ theme: "harbor", mode: "light", ...THEME_CARDS });
    expect((await user.get("/")).text).toContain('data-theme="harbor" data-mode="light"');
    expect((await admin.get("/")).text).toContain('data-theme="calomir" data-mode="dark"');
    await user.put("/api/me/appearance").send({ theme: "harbor", mode: "system" });
    expect((await user.get("/")).text).toContain('data-theme="harbor" data-mode="system"');
  });

  it("saves a user's cards on their own, renders them into the page, and resets them", async () => {
    expect((await user.put("/api/me/appearance").send({ cardOpacity: 82 })).status).toBe(400);
    expect((await user.put("/api/me/appearance").send({ card: "mirror" })).status).toBe(400);
    const chosen = await user.put("/api/me/appearance").send({ card: "frosted", cardOpacity: 80 });
    expect(chosen.status).toBe(200);
    // Saving the cards leaves the theme and mode as they were.
    expect((chosen.body as View).effective).toEqual({ theme: "harbor", mode: "system", card: "frosted", cardOpacity: 80 });
    expect((chosen.body as View).preference).toEqual({ theme: "harbor", mode: "system", card: "frosted", cardOpacity: 80 });
    expect((await user.get("/")).text).toContain('data-mode="system" data-card="frosted" data-card-opacity="80"');
    await user.put("/api/me/appearance").send({ card: null, cardOpacity: null });
    const page = (await user.get("/")).text;
    expect(page).toContain('data-theme="harbor" data-mode="system">');
    expect(page).not.toContain("data-card");
  });

  it("changes branding and the defaults for everyone who hasn't chosen", async () => {
    expect((await admin.put("/api/admin/appearance").send({ instanceName: "Home Lab", logo: null, defaultTheme: "ghost", defaultMode: "dark", defaultLanguage: "en" })).status).toBe(400);
    const saved = await admin.put("/api/admin/appearance").send({ instanceName: " Home <Lab> ", logo: "mdi-home", defaultTheme: "harbor", defaultMode: "light", defaultLanguage: "en" });
    expect(saved.status).toBe(200);
    const guest = (await instance.agent().get("/api/appearance")).body as View;
    expect(guest).toMatchObject({ instanceName: "Home <Lab>", logo: "mdi-home", effective: { theme: "harbor", mode: "light" } });
    const page = (await instance.agent().get("/")).text;
    expect(page).toContain("<title>Home &lt;Lab&gt;</title>");
    expect(page).toContain('data-theme="harbor" data-mode="light"');
    const audit = (await admin.get("/api/admin/audit")).body as { action: string; details: { fields?: string[] } | null }[];
    expect(audit.find((entry) => entry.action === "appearance.update")?.details?.fields).toEqual(["instanceName", "logo", "defaultTheme", "defaultMode"]);
  });

  it("keeps the defaults as Guest's preferences: users without their own value follow them", async () => {
    const fresh = instance.agent();
    expect((await admin.post("/api/admin/users").send({ username: "newcomer", password: "velvet kettle orbit" })).status).toBe(201);
    expect((await fresh.post("/api/auth/login").send({ username: "newcomer", password: "velvet kettle orbit" })).status).toBe(200);
    const view = (await fresh.get("/api/appearance")).body as View;
    expect(view.preference).toEqual({ theme: null, mode: null, ...NO_CARD_CHOICE });
    expect(view.effective).toEqual({ theme: "harbor", mode: "light", ...THEME_CARDS });
    expect((await admin.get("/api/admin/appearance")).body).toEqual({ instanceName: "Home <Lab>", logo: "mdi-home", defaultTheme: "harbor", defaultMode: "light", defaultLanguage: "en" });
  });

  it("keeps installed themes and choices across a restart", async () => {
    await instance.stop(true);
    await start();
    const view = (await user.get("/api/appearance")).body as View;
    expect(view.themes.map((theme) => theme.name)).toEqual(["calomir", "harbor"]);
    expect(view.preference).toEqual({ theme: "harbor", mode: "system", ...NO_CARD_CHOICE });
    expect(view.instanceName).toBe("Home <Lab>");
  });

  it("won't remove the built-in theme; removing another, even the default, moves everyone to the built-in theme", async () => {
    expect((await admin.delete("/api/admin/themes/calomir").send({})).status).toBe(409);
    const listed = (await admin.get("/api/admin/themes")).body as { name: string; users: number }[];
    expect(listed.find((theme) => theme.name === "harbor")?.users).toBe(1);
    expect(((await admin.get("/api/admin/appearance")).body as { defaultTheme: string }).defaultTheme).toBe("harbor");
    expect((await admin.delete("/api/admin/themes/harbor").send({})).status).toBe(204);
    const view = (await user.get("/api/appearance")).body as View;
    expect(view.preference).toEqual({ theme: "calomir", mode: "system", ...NO_CARD_CHOICE });
    expect(view.effective).toEqual({ theme: "calomir", mode: "system", ...THEME_CARDS });
    expect((await user.get("/")).text).toContain('data-theme="calomir" data-mode="system"');
    expect(((await admin.get("/api/admin/appearance")).body as { defaultTheme: string }).defaultTheme).toBe("calomir");
    expect((await instance.agent().get("/")).text).toContain('data-theme="calomir" data-mode="light"');
  });
});
