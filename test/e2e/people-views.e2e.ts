/**
 * Purpose: Browser tests of people views (#32): an admin picks a group's view and links a person's account in the
 *          widget's Data filters, and the person then sees their own name and no one else's.
 * Responsibilities: Choose "Self and anonymous" for a group, link a person to an account picked from the service's
 *                   list, unlink and link again, check what the person's widget receives, and that the Data filters
 *                   tab keeps its layout on a desktop, a tablet and a phone.
 * Dependencies: @playwright/test, node:http, ./server-process, ./layout-checks, ./pinned-navigation, ../support/secrets,
 *               ../support/widget-packages
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { devices, expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { layoutProblems } from "./layout-checks.js";
import { pinnedContext } from "./pinned-navigation.js";
import { ServerProcess } from "./server-process.js";
import { testedSecretVia } from "../support/secrets.js";
import { packageBase64, statsManifest } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ANN = { username: "ann", password: "staple kettle orbit" };
const ENTRY = "e2222222-2222-4222-8222-222222222222";
const ROWS = [
  { user_id: 11, friendly_name: "Ann Real", user_thumb: "https://plex.tv/ann.png", total_plays: 9 },
  { user_id: 22, friendly_name: "Bob Real", user_thumb: "https://plex.tv/bob.png", total_plays: 4 },
];
let server: ServerProcess;
let tautulli: Server;
let admin: APIRequestContext;
let widget = "";

test.describe.configure({ mode: "serial" });

async function signIn(browser: Browser, user: { username: string; password: string }, options: Parameters<Browser["newContext"]>[0] = {}): Promise<Page> {
  const page = await (await pinnedContext(browser, options)).newPage();
  await page.goto(`${server.baseUrl}/signin`);
  await page.getByLabel("Username").fill(user.username);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: `Welcome, ${user.username}` })).toBeVisible();
  return page;
}

test.beforeAll(async () => {
  tautulli = createServer((request, response) => {
    const cmd = new URL(request.url ?? "/", "http://x").searchParams.get("cmd");
    const body = cmd === "get_users" ? { response: { data: ROWS.map((row) => ({ user_id: row.user_id, friendly_name: row.friendly_name })) } }
      : { response: { data: [{ stat_id: "top_users", rows: ROWS }] } };
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => tautulli.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${String((tautulli.address() as AddressInfo).port)}`;
  server = await ServerProcess.start();
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();
  admin = await playwrightRequest.newContext({ baseURL: server.baseUrl });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  const family = ((await (await admin.post("/api/admin/groups", { data: { key: "family", name: "Family" } })).json()) as { id: string }).id;
  const ann = ((await (await admin.post("/api/admin/users", { data: { ...ANN, displayName: "Ann" } })).json()) as { id: string }).id;
  expect((await admin.put(`/api/admin/groups/${family}/members/${ann}`, { data: {} })).status()).toBe(204);
  expect((await admin.post("/api/admin/widget-packages", { data: { data: packageBase64(statsManifest()) } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/stats", { data: { enabled: true } })).status()).toBe(204);
  const secret = await testedSecretVia(admin, { name: "Tautulli key", service: "tautulli", credential: { type: "key", value: "key" }, allowedOrigins: [origin] });
  widget = ((await (await admin.post("/api/admin/widgets", { data: { type: "stats", title: "Stats", allowGroups: [family], settings: { services: [{ id: ENTRY, name: "Tautulli", kind: "tautulli", url: origin, secretId: secret }] } } })).json()) as { id: string }).id;
});

test.afterAll(async () => {
  await admin.dispose();
  await server.stop();
  await new Promise<void>((resolve) => { tautulli.close(() => { resolve(); }); });
});

/** What Ann's widget receives. */
async function annSees(): Promise<string> {
  const ann = await playwrightRequest.newContext({ baseURL: server.baseUrl });
  expect((await ann.post("/api/auth/login", { data: ANN })).status()).toBe(200);
  const response = await ann.post(`/api/widgets/${widget}/actions/homeStats`, { data: { service: ENTRY } });
  expect(response.status()).toBe(200);
  const text = await response.text();
  await ann.dispose();
  return text;
}

test("an admin gives a group Self and anonymous and links a person, who then sees only their own name", async ({ browser }) => {
  expect(await annSees()).not.toMatch(/Real|plex\.tv/);
  const page = await signIn(browser, ADMIN, { viewport: { width: 1280, height: 1000 } });
  await page.goto(`${server.baseUrl}/settings/widgets/configuration`);
  await page.getByRole("button", { name: "Edit Stats" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Stats" });
  await edit.getByRole("tab", { name: "What each sees" }).click();
  await edit.getByLabel("Add a group to Tautulli").selectOption({ label: "Family" });
  // Nothing chosen reads as Anonymous.
  await expect(edit.getByLabel("Family: Anonymous (Tautulli)")).toBeChecked();
  await edit.getByLabel("Family: Self and anonymous (Tautulli)").check();
  await expect(edit.getByLabel("Family: Anonymous (Tautulli)")).not.toBeChecked();
  // Accounts come from the service's list; linking saves at once.
  await edit.getByLabel("Person to link on Tautulli").selectOption({ label: "Ann (ann)" });
  await edit.getByLabel("Their account on Tautulli").selectOption({ label: "Bob Real" });
  await edit.getByRole("button", { name: "Link", exact: true }).click();
  await expect(edit.getByText("Ann (ann) is Bob Real")).toBeVisible();
  await edit.getByRole("button", { name: "Unlink Ann (ann) from Tautulli" }).click();
  await expect(edit.getByText("No one is linked yet.")).toBeVisible();
  await edit.getByLabel("Person to link on Tautulli").selectOption({ label: "Ann (ann)" });
  await edit.getByLabel("Their account on Tautulli").selectOption({ label: "Ann Real" });
  await edit.getByRole("button", { name: "Link", exact: true }).click();
  await expect(edit.getByText("Ann (ann) is Ann Real")).toBeVisible();
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();

  const seen = await annSees();
  expect(seen).toContain("Ann Real");
  expect(seen).not.toMatch(/Bob Real|bob\.png/);
});

const SCREENS = [
  { name: "desktop", profile: { viewport: { width: 1280, height: 800 } }, touch: false },
  { name: "tablet", profile: { viewport: devices["iPad Mini"].viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 1 }, touch: true },
  { name: "phone", profile: { viewport: devices["Pixel 7"].viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 1 }, touch: true },
] as const;

for (const screen of SCREENS) {
  test(`the People table and linked accounts keep their layout on a ${screen.name}`, async ({ browser }) => {
    const page = await signIn(browser, ADMIN, screen.profile);
    await page.goto(`${server.baseUrl}/settings/widgets/configuration`);
    await page.getByRole("button", { name: "Edit Stats" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Stats" });
    await edit.getByRole("tab", { name: "What each sees" }).click();
    await expect(edit.getByText("Ann (ann) is Ann Real")).toBeVisible();
    await page.waitForLoadState("networkidle");
    if (process.env["PEOPLE_SHOT"] !== undefined) {
      await edit.screenshot({ path: `${process.env["PEOPLE_SHOT"]}/${screen.name}.png` });
    }
    expect(await layoutProblems(page, screen.touch)).toEqual([]);
  });
}
