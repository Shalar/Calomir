/**
 * Purpose: Browser tests of services people sign in to themselves: the admin sets one up with only an address, a
 *          person signs in through Calomir's Sign in dialog on Home (a wrong password is refused, nothing saved), and
 *          signs out; signs in with Jellyfin Quick Connect (the code shown, the dialog finishing on its own); the
 *          dialog keeps its layout on a desktop, a tablet and a phone.
 * Dependencies: @playwright/test, node:http, ./server-process, ./layout-checks, ./pinned-navigation, ../support/widget-packages
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { devices, expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { layoutProblems } from "./layout-checks.js";
import { pinnedContext } from "./pinned-navigation.js";
import { ServerProcess } from "./server-process.js";
import { flowsManifest, packageBase64, requestsManifest } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ANN = { username: "ann", password: "staple kettle orbit" };
const ENTRY = "e3333333-3333-4333-8333-333333333333";
let server: ServerProcess;
let seerr: Server;
let jellyfin: Server;
let quickConnectPolls = 0;
let admin: APIRequestContext;
let origin = "";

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
  seerr = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk: Buffer) => { raw += chunk.toString(); });
    request.on("end", () => {
      if (request.url === "/api/v1/auth/local") {
        const body = JSON.parse(raw) as { email: string; password: string };
        const ok = body.email === "ann@x" && body.password === "ann-pw";
        response.writeHead(ok ? 200 : 403, { "content-type": "application/json", ...(ok ? { "set-cookie": "connect.sid=s1; Path=/" } : {}) }).end(JSON.stringify(ok ? { id: 1 } : { message: "Access denied." }));
      } else if ((request.headers.cookie ?? "").includes("connect.sid=s1")) {
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: 1, email: "ann@x" }));
      } else {
        response.writeHead(request.url === "/" ? 200 : 403, { "content-type": "application/json" }).end("{}");
      }
    });
  });
  await new Promise<void>((resolve) => seerr.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${String((seerr.address() as AddressInfo).port)}`;
  // A Jellyfin whose Quick Connect is approved on the second poll.
  jellyfin = createServer((request, response) => {
    const send = (status: number, value: unknown): void => { response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value)); };
    request.resume();
    request.on("end", () => {
      if (request.url === "/QuickConnect/Initiate") {
        send(200, { Secret: "qc", Code: "654321" });
      } else if (request.url === "/QuickConnect/Connect?secret=qc") {
        quickConnectPolls += 1;
        send(200, { Secret: "qc", Code: "654321", Authenticated: quickConnectPolls >= 2 });
      } else if (request.url === "/Users/AuthenticateWithQuickConnect") {
        send(200, { AccessToken: "jf-token", User: { Id: "jf-1" } });
      } else {
        send(request.headers.authorization === "MediaBrowser Token=\"jf-token\"" ? 200 : 401, { ServerName: "jf" });
      }
    });
  });
  await new Promise<void>((resolve) => jellyfin.listen(0, "127.0.0.1", resolve));
  const jellyfinUrl = `http://127.0.0.1:${String((jellyfin.address() as AddressInfo).port)}`;
  server = await ServerProcess.start();
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();
  admin = await playwrightRequest.newContext({ baseURL: server.baseUrl });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  const family = ((await (await admin.post("/api/admin/groups", { data: { key: "family", name: "Family" } })).json()) as { id: string }).id;
  const ann = ((await (await admin.post("/api/admin/users", { data: ANN })).json()) as { id: string }).id;
  expect((await admin.put(`/api/admin/groups/${family}/members/${ann}`, { data: {} })).status()).toBe(204);
  expect((await admin.post("/api/admin/widget-packages", { data: { data: packageBase64(requestsManifest()) } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/requests", { data: { enabled: true } })).status()).toBe(204);
  expect((await admin.post("/api/admin/widget-packages", { data: { data: packageBase64(flowsManifest()) } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/media", { data: { enabled: true } })).status()).toBe(204);
  expect((await admin.post("/api/admin/widgets", { data: { type: "media", title: "Media", allowGroups: [family], settings: { services: [{ id: "e4444444-4444-4444-8444-444444444444", name: "Jellyfin", kind: "jellyfin", url: jellyfinUrl }] } } })).status()).toBe(201);
  // An OAuth service, for the admin's app box (its provider is never reached here).
  const tasks = { sdk: 1, id: "tasks", version: "1.0.0", title: "Tasks", description: "OAuth test widget.", ui: { entry: "index.html" },
    services: { tasks: { label: "Tasks", url: "base", userSignIn: true, signInFlow: "oauth", testPath: "/me", secret: { type: "key", header: "Authorization", format: "Bearer {secret}" },
      oauth: { deviceUrl: "http://127.0.0.1:9/device", tokenUrl: "http://127.0.0.1:9/token", scopes: ["tasks.read"] } } },
    settings: [{ type: "services", key: "services", label: "Tasks", kinds: ["tasks"], min: 1, max: 1 }], actions: [] };
  expect((await admin.post("/api/admin/widget-packages", { data: { data: packageBase64(tasks) } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/tasks", { data: { enabled: true } })).status()).toBe(204);
  expect((await admin.post("/api/admin/widgets", { data: { type: "tasks", title: "Tasks", allowGroups: [family], settings: { services: [{ id: "e5555555-5555-4555-8555-555555555555", name: "Tasks", kind: "tasks", url: "http://127.0.0.1:9" }] } } })).status()).toBe(201);
  expect((await admin.post("/api/admin/widgets", { data: { type: "requests", title: "Requests", allowGroups: [family], settings: { services: [{ id: ENTRY, name: "Seerr", kind: "seerr", url: origin }] } } })).status()).toBe(201);
});

test.afterAll(async () => {
  await admin.dispose();
  await server.stop();
  await new Promise<void>((resolve) => { seerr.close(() => { resolve(); }); });
  await new Promise<void>((resolve) => { jellyfin.close(() => { resolve(); }); });
});

test("the admin's service editor asks only for an address", async ({ browser }) => {
  const page = await signIn(browser, ADMIN, { viewport: { width: 1280, height: 1000 } });
  await page.goto(`${server.baseUrl}/settings/widgets/configuration`);
  await page.getByRole("button", { name: "Edit Requests" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Requests" });
  await expect(edit.getByText("Each person signs in to Seerr themselves")).toBeVisible();
  await expect(edit.getByLabel("Seerr address")).toHaveValue(origin);
  await edit.getByRole("button", { name: "Test" }).click();
  await expect(edit.getByText("It works.")).toBeVisible();
});

test("a person signs in through Calomir's dialog, is refused a wrong password, and signs out", async ({ browser }) => {
  const page = await signIn(browser, ANN, { viewport: { width: 1280, height: 1000 } });
  await page.getByRole("region", { name: "Requests" }).getByRole("button", { name: "Sign in" }).click();
  const dialog = page.getByRole("dialog", { name: "Sign in: Requests" });
  await expect(dialog.getByText("Not signed in")).toBeVisible();
  // One service, not signed in yet: its form is already open.
  await dialog.getByLabel("Username").fill("ann@x");
  await dialog.getByLabel("Password", { exact: true }).fill("wrong");
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Seerr");
  await expect(dialog.getByText("Not signed in")).toBeVisible();
  await dialog.getByLabel("Password", { exact: true }).fill("ann-pw");
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog.getByText("Signed in", { exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Password", { exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Sign out of Seerr" }).click();
  await expect(dialog.getByText("Not signed in")).toBeVisible();
  // Its form opens again by itself (the only service, not signed in).
  await dialog.getByLabel("Username").fill("ann@x");
  await dialog.getByLabel("Password", { exact: true }).fill("ann-pw");
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog.getByText("Signed in", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
});

test("a person signs in with Jellyfin Quick Connect: the dialog shows the code and finishes on its own", async ({ browser }) => {
  const page = await signIn(browser, ANN, { viewport: { width: 1280, height: 1000 } });
  await page.getByRole("region", { name: "Media" }).getByRole("button", { name: "Sign in" }).click();
  const dialog = page.getByRole("dialog", { name: "Sign in: Media" });
  await expect(dialog.getByRole("button", { name: "Type the API key instead" })).toBeVisible();
  await dialog.getByRole("button", { name: "Sign in with Jellyfin" }).click();
  await expect(dialog.getByLabel("Quick Connect code")).toHaveText("654321");
  await expect(dialog.getByText("Signed in", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByLabel("Quick Connect code")).toHaveCount(0);
});

const SCREENS = [
  { name: "desktop", profile: { viewport: { width: 1280, height: 800 } }, touch: false },
  { name: "tablet", profile: { viewport: devices["iPad Mini"].viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 1 }, touch: true },
  { name: "phone", profile: { viewport: devices["Pixel 7"].viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 1 }, touch: true },
] as const;

for (const screen of SCREENS) {
  test(`the OAuth app box keeps its layout on a ${screen.name}`, async ({ browser }) => {
    const page = await signIn(browser, ADMIN, screen.profile);
    await page.goto(`${server.baseUrl}/settings/widgets/configuration`);
    await page.getByRole("button", { name: "Edit Tasks" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Tasks" });
    await expect(edit.getByLabel("Client id")).toBeVisible();
    await expect(edit.getByText("Set Calomir's public address")).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await layoutProblems(page, screen.touch)).toEqual([]);
  });

  test(`the Sign in dialog keeps its layout on a ${screen.name}`, async ({ browser }) => {
    const page = await signIn(browser, ANN, screen.profile);
    await page.getByRole("region", { name: "Requests" }).getByRole("button", { name: "Sign in" }).click();
    const dialog = page.getByRole("dialog", { name: "Sign in: Requests" });
    await dialog.getByRole("button", { name: "Change Seerr sign-in" }).click();
    await expect(dialog.getByLabel("Password", { exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await layoutProblems(page, screen.touch)).toEqual([]);
  });
}

test("moving a service warns the admin how many people sign in again, and tells them why", async ({ browser }) => {
  // Ann is signed in to Seerr (above). The admin points it at another address: before saving, they're told.
  const page = await signIn(browser, ADMIN, { viewport: { width: 1280, height: 1000 } });
  await page.goto(`${server.baseUrl}/settings/widgets/configuration`);
  await page.getByRole("button", { name: "Edit Requests" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Requests" });
  const warning = edit.getByText("1 person is signed in to Seerr here.", { exact: false });
  await expect(warning).toHaveCount(0);
  await edit.getByLabel("Seerr address").fill(origin.replace("127.0.0.1", "localhost"));
  await expect(warning).toBeVisible();
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();

  // Ann's sign-in didn't follow: she's asked to sign in again, and told why.
  const ann = await signIn(browser, ANN, { viewport: { width: 1280, height: 1000 } });
  await ann.getByRole("region", { name: "Requests" }).getByRole("button", { name: "Sign in" }).click();
  const dialog = ann.getByRole("dialog", { name: "Sign in: Requests" });
  await expect(dialog.getByText("Seerr's address changed, so you're signed out: sign in again")).toBeVisible();
  await dialog.getByLabel("Username").fill("ann@x");
  await dialog.getByLabel("Password", { exact: true }).fill("ann-pw");
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog.getByText("Signed in", { exact: true })).toBeVisible();
});
