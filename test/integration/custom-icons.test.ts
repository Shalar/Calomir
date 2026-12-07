/**
 * Purpose: Integration tests for the instance's own icons (custom-<name>), on every database.
 * Responsibilities: Upload, list with usage, serve with sandboxing headers and an ETag, replace, rename (updating the
 *                   entries that use it), delete; only icons.manage may change them, menu.manage may list names;
 *                   unsafe or mismatched files and bad names are refused in plain words.
 * Dependencies: vitest, @diademwom/db, ../support/test-instance, ../support/test-databases, ../../src/db/database-opener,
 *               ../../src/system/data-upgrades
 */
import { DatabaseConnector } from "@diademwom/db";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DatabaseOpener } from "../../src/db/database-opener.js";
import { DataUpgrades } from "../../src/system/data-upgrades.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const EDITOR = { username: "editor", password: "staple kettle orbit" };
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>').toString("base64");
const OTHER_SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5"/></svg>').toString("base64");

describe(`custom icons on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  let editor: supertest.Agent;

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    const group = ((await admin.post("/api/admin/groups").send({ key: "editors", name: "Editors" })).body as { id: string }).id;
    expect((await admin.put(`/api/admin/groups/${group}/permissions/menu.manage`).send({})).status).toBe(204);
    const user = ((await admin.post("/api/admin/users").send(EDITOR)).body as { id: string }).id;
    expect((await admin.put(`/api/admin/groups/${group}/members/${user}`).send({})).status).toBe(204);
    editor = instance.agent();
    expect((await editor.post("/api/auth/login").send(EDITOR)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("uploads an icon and serves it sandboxed, with an ETag", async () => {
    expect((await admin.post("/api/admin/icons").send({ name: "my-app", data: SVG })).status).toBe(201);
    const served = await instance.agent().get("/api/icons/custom/my-app");
    expect(served.status).toBe(200);
    expect(served.headers["content-type"]).toContain("image/svg+xml");
    expect(served.headers["content-security-policy"]).toContain("sandbox");
    expect(served.headers["x-content-type-options"]).toBe("nosniff");
    const etag = served.headers["etag"] ?? "";
    expect((await instance.agent().get("/api/icons/custom/my-app").set("If-None-Match", etag)).status).toBe(304);
    expect((await instance.agent().get("/api/icons/custom/nope")).status).toBe(404);
  });

  it("refuses bad names, duplicates and unsafe or mismatched files", async () => {
    const badName = await admin.post("/api/admin/icons").send({ name: "My App", data: SVG });
    expect(badName.status).toBe(400);
    expect((badName.body as { error: { fields: unknown } }).error.fields).toEqual([{ path: "name", code: "invalid_format" }]);
    const duplicate = await admin.post("/api/admin/icons").send({ name: "my-app", data: SVG });
    expect(duplicate.status).toBe(409);
    const script = await admin.post("/api/admin/icons").send({ name: "evil", data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString("base64") });
    expect(script.status).toBe(400);
    expect((script.body as { error: { message: string } }).error.message).toContain("SVG can't be used");
    const fake = await admin.post("/api/admin/icons").send({ name: "fake", data: Buffer.from("MZ not an image").toString("base64") });
    expect((fake.body as { error: { message: string } }).error.message).toContain("isn't an SVG, PNG");
  });

  it("lets menu.manage use icons but not change them", async () => {
    expect((await editor.get("/api/admin/menu/custom-icons")).body).toEqual(["my-app"]);
    expect((await editor.get("/api/admin/icons")).status).toBe(403);
    expect((await editor.post("/api/admin/icons").send({ name: "x", data: SVG })).status).toBe(403);
    expect((await editor.post("/api/admin/menu/entries").send({ kind: "item", label: "App", url: "https://app.example", icon: "custom-my-app" })).status).toBe(201);
  });

  it("lists where an icon is used, replaces its file, and renames it with its entries", async () => {
    const listed = (await admin.get("/api/admin/icons")).body as { name: string; usedBy: { label: string }[] }[];
    expect(listed[0]).toMatchObject({ name: "my-app", usedBy: [{ label: "App" }] });
    const before = (await instance.agent().get("/api/icons/custom/my-app")).headers["etag"];
    expect((await admin.put("/api/admin/icons/my-app").send({ data: OTHER_SVG })).status).toBe(204);
    expect((await instance.agent().get("/api/icons/custom/my-app")).headers["etag"]).not.toBe(before);
    const renamed = await admin.post("/api/admin/icons/my-app/rename").send({ name: "our-app", updateEntries: true });
    expect(renamed.body).toEqual({ updated: 1 });
    const tree = (await admin.get("/api/admin/menu")).body as { entries: { label: string; icon: string | null }[] };
    expect(tree.entries.find((entry) => entry.label === "App")?.icon).toBe("custom-our-app");
  });

  it("deletes an icon, saying which entries used it, and audits every change", async () => {
    const removed = await admin.delete("/api/admin/icons/our-app").send({});
    expect(removed.body).toEqual({ usedBy: ["App"] });
    expect((await instance.agent().get("/api/icons/custom/our-app")).status).toBe(404);
    const actions = ((await admin.get("/api/admin/audit")).body as { action: string }[]).map((event) => event.action);
    expect(actions).toEqual(expect.arrayContaining(["icons.upload", "icons.replace", "icons.rename", "icons.delete"]));
  });

  it("rewrites menu entries and the logo saved as custom:<name> to custom-<name>, once", async () => {
    const entry = ((await admin.post("/api/admin/menu/entries").send({ kind: "item", label: "Old icon", url: "https://old.example.test/", icon: "custom-old-app", allowGroups: [] })).body as { id: string }).id;
    const opener = new DatabaseOpener(new DatabaseConnector(), "migrations");
    const orm = await opener.connect(database.url);
    try {
      const em = orm.em.fork();
      const q = (name: string): string => (testDialect === "mariadb" ? `\`${name}\`` : `"${name}"`);
      // As saved before icon-resolver 0.4: the colon form, on an entry and as the logo.
      await em.getConnection().execute(`update ${q("calomir_menu_item")} set ${q("icon")} = 'custom:old-app' where ${q("id")} = '${entry}'`);
      await em.getConnection().execute(`delete from ${q("calomir_system_state")} where ${q("key")} in ('appearance.branding', 'upgrade.2026-12.customIconDash')`);
      await em.getConnection().execute(`insert into ${q("calomir_system_state")} (${q("key")}, ${q("value")}, ${q("updated_at")}) values ('appearance.branding', '{"instanceName":"Home","logo":"custom:old-app"}', '2026-12-06 00:00:00')`);
      await new DataUpgrades().run(em);
      await new DataUpgrades().run(em);
      const icon = await em.getConnection().execute<{ icon: string }[]>(`select ${q("icon")} as icon from ${q("calomir_menu_item")} where ${q("id")} = '${entry}'`);
      expect(icon[0]?.icon).toBe("custom-old-app");
      const branding = await em.getConnection().execute<{ value: unknown }[]>(`select ${q("value")} as value from ${q("calomir_system_state")} where ${q("key")} = 'appearance.branding'`);
      const value: unknown = branding[0]?.value;
      expect(typeof value === "string" ? JSON.parse(value) : value).toEqual({ instanceName: "Home", logo: "custom-old-app" });
    } finally {
      await orm.close(true);
    }
  });
});
