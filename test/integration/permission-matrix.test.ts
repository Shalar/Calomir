/**
 * Purpose: Proves every permission does what it says, on every database: a user holding only that permission reaches
 *          the routes it's for and is refused every route of a permission they don't hold.
 * Responsibilities: One group and one user per permission (a refinement with its parent, as it only counts with it;
 *                   a parent without the refinements it brings by default, to prove removing one takes it away);
 *                   for every route that declares a permission, check each user: refused (403) when their permissions
 *                   don't cover it, whatever the method; let through (not 401 or 403) for GET routes without an id in
 *                   the path when they do. "Covers" is Calomir's own rule (EffectivePermissions: system.admin implies
 *                   everything, a refinement counts only with its parent).
 * Dependencies: vitest, supertest, ../support (test-instance, test-databases, route-inventory), ../../src (app module,
 *               permission catalog, effective permissions)
 * Notes: Writes the user may make aren't sent (some would really act: send a test email, ask GitHub), and the guard
 *        refuses before any handler runs, so the refusals change nothing. Routes are read from the app's own modules,
 *        so a new route is checked without touching this file.
 */
import "reflect-metadata";
import type { DatabaseConnector } from "@diademwom/db";
import { IconFetcher, MemoryIconStore } from "@diademwom/icon-resolver/server";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NormalModeModule } from "../../src/app/normal-mode.module.js";
import type { OidcClientFactory } from "../../src/auth/oidc/oidc-client.js";
import { DEFAULT_SESSION_LIFETIME } from "../../src/config/session-lifetime.js";
import type { DatabaseHandle } from "../../src/db/database-handle.js";
import { EffectivePermissions } from "../../src/permissions/effective-permissions.js";
import { parentOf, PERMISSION_CATALOG, type PermissionName } from "../../src/permissions/permission-catalog.js";
import { SecretVault } from "../../src/secrets/secret-vault.js";
import type { ThemeCatalog } from "../../src/themes/theme-catalog.js";
import { listRoutes } from "../support/route-inventory.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const SOME_ID = "00000000-0000-4000-8000-000000000000";

/** Every route that declares a permission, as the running app registers them. */
const ROUTES = listRoutes(NormalModeModule.forRoot({
  database: {} as DatabaseHandle,
  connector: {} as DatabaseConnector,
  vault: SecretVault.withKey(Buffer.alloc(32)),
  config: { version: 1, trustedProxies: [] },
  oidcClients: {} as OidcClientFactory,
  sessionLifetime: DEFAULT_SESSION_LIFETIME,
  iconFetcher: new IconFetcher({ store: new MemoryIconStore() }),
  themes: {} as ThemeCatalog,
})).flatMap((route) => (route.access?.kind === "permission" ? [{ ...route, permission: route.access.permission }] : []));

/** What a group granted `permission` holds: it, and its parent for a refinement (which only counts with it). */
function grantsFor(permission: PermissionName): PermissionName[] {
  const parent = parentOf(permission);
  return parent === undefined ? [permission] : [parent, permission];
}

/** Refinements granted along with their parent by default: the parent's holder has them removed, to test it alone. */
function refinementsOf(permission: PermissionName): PermissionName[] {
  return PERMISSION_CATALOG.map((info) => info.name).filter((name) => parentOf(name) === permission);
}

describe(`each permission on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  const agents = new Map<PermissionName, supertest.Agent>();

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    const admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    for (const [index, info] of PERMISSION_CATALOG.entries()) {
      const key = `holds-${String(index)}`;
      const group = await admin.post("/api/admin/groups").send({ key, name: `Holds ${info.name}` });
      expect(group.status, JSON.stringify(group.body)).toBe(201);
      const groupId = (group.body as { id: string }).id;
      for (const granted of grantsFor(info.name)) {
        expect((await admin.put(`/api/admin/groups/${groupId}/permissions/${granted}`).send({})).status).toBe(204);
      }
      // Manage users brings Reset passwords with it unless removed: removing it must take that access away.
      for (const refinement of refinementsOf(info.name)) {
        await admin.delete(`/api/admin/groups/${groupId}/permissions/${refinement}`).send({});
      }
      const holds = ((await admin.get("/api/admin/groups")).body as { id: string; permissions?: string[] }[]).find((candidate) => candidate.id === groupId)?.permissions;
      expect([...(holds ?? [])].sort(), info.name).toEqual([...grantsFor(info.name)].sort());
      const person = { username: `holder${String(index)}`, password: `staple kettle orbit lantern ${String(index)}` };
      const user = await admin.post("/api/admin/users").send(person);
      expect(user.status, JSON.stringify(user.body)).toBe(201);
      expect((await admin.put(`/api/admin/groups/${groupId}/members/${(user.body as { id: string }).id}`).send({})).status).toBe(204);
      const agent = instance.agent();
      expect((await agent.post("/api/auth/login").send(person)).status).toBe(200);
      agents.set(info.name, agent);
    }
  }, 120_000);

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("finds the routes to check", () => {
    expect(ROUTES.length).toBeGreaterThan(40);
    // Every permission guards at least one route (a permission nothing checks would be a promise nobody keeps), but
    // system.admin, which works by implying all the others.
    const guarding = new Set<string>(ROUTES.map((route) => route.permission));
    expect(PERMISSION_CATALOG.map((info) => info.name).filter((name) => name !== "system.admin" && !guarding.has(name))).toEqual([]);
  });

  it("refuses every route a permission doesn't cover, and lets through the ones it does", async () => {
    const problems: string[] = [];
    for (const info of PERMISSION_CATALOG) {
      const agent = agents.get(info.name);
      if (agent === undefined) {
        throw new Error(`no user for ${info.name}`);
      }
      const held = new EffectivePermissions(new Set(grantsFor(info.name)));
      for (const route of ROUTES) {
        const path = route.path.replace(/:[A-Za-z]+/g, SOME_ID);
        const allowed = held.has(route.permission);
        if (!allowed) {
          const method = route.method.toLowerCase() as "get" | "post" | "put" | "delete" | "patch";
          const answer = await (method === "get" ? agent.get(path) : agent[method](path).send({}));
          if (answer.status !== 403) {
            problems.push(`${info.name}: ${route.method} ${route.path} (needs ${route.permission}) answered ${String(answer.status)}, not 403`);
          }
        } else if (route.method === "GET" && !route.path.includes(":")) {
          const answer = await agent.get(path);
          if (answer.status === 401 || answer.status === 403) {
            problems.push(`${info.name}: GET ${route.path} (needs ${route.permission}) was refused with ${String(answer.status)}: ${JSON.stringify(answer.body).slice(0, 160)}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  }, 300_000);
});
