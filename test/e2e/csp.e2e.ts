/**
 * Purpose: Browser test that the app's Content-Security-Policy doesn't break any screen.
 * Responsibilities: Visit the setup wizard, sign-in, Home with the calendar widget, a framed menu item, every
 *                   Settings tab and every Account tab, and fail on any CSP violation reported by the browser
 *                   (console messages and securitypolicyviolation events, in the page and its frames).
 * Dependencies: @playwright/test, node:http, ./server-process, ../support/fake-arr, ../support/widget-packages, ../support/secrets
 * Notes: The policy itself is unit-tested (test/unit/request-safety.test.ts); this checks it against the real build.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { FakeArr } from "../support/fake-arr.js";
import { testedSecretVia } from "../support/secrets.js";
import { calendarPackageBase64 } from "../support/widget-packages.js";
import { pinnedContext } from "./pinned-navigation.js";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const SETTINGS_PAGES = ["people/users", "people/groups", "menu/editor", "widgets/configuration", "widgets/installation", "widgets/secrets", "appearance/branding", "appearance/themes", "system/sign-in", "system/single-sign-on", "system/audit-log"];
const ACCOUNT_TABS = ["profile", "security", "appearance"];

let server: ServerProcess;
let admin: APIRequestContext;
let sonarr: FakeArr;
let apps: Server;

/** Opens a page that records every CSP violation it or its frames report. */
async function watchedPage(browser: Browser): Promise<{ page: Page; violations: string[] }> {
  const page = await (await pinnedContext(browser, { viewport: { width: 1280, height: 900 } })).newPage();
  const violations: string[] = [];
  page.on("console", (message) => {
    // The widget CSP's webrtc 'block' guards WebRTC where browsers enforce it; Chromium doesn't, and only says so.
    const unenforced = message.text().includes('Unrecognized Content-Security-Policy directive \'webrtc\'');
    if (!unenforced && /Content[- ]Security[- ]Policy|Refused to (load|execute|apply|frame|connect)/i.test(message.text())) {
      violations.push(`${page.url()}: ${message.text()}`);
    }
  });
  await page.exposeFunction("reportCspViolation", (text: string) => { violations.push(text); });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      void (window as unknown as { reportCspViolation: (text: string) => Promise<void> }).reportCspViolation(`${location.href}: ${event.violatedDirective} blocked ${event.blockedURI}`);
    });
  });
  return { page, violations };
}

test.beforeAll(async () => {
  apps = createServer((_request, response) => { response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Wiki</title><h1>Wiki</h1>"); });
  await new Promise<void>((resolve) => apps.listen(0, "127.0.0.1", resolve));
  sonarr = await FakeArr.start({ kind: "sonarr", apiKey: "csp-sonarr-key", tags: [], items: [] });
  server = await ServerProcess.start();
});

test.afterAll(async () => {
  await admin.dispose();
  await server.stop();
  await sonarr.stop();
  await new Promise<void>((resolve) => apps.close(() => { resolve(); }));
});

test("no screen is blocked by the Content-Security-Policy", async ({ browser }) => {
  // The setup wizard, before setup is done.
  const setupPage = await watchedPage(browser);
  await setupPage.page.goto(server.baseUrl);
  await expect(setupPage.page.getByLabel("Setup token")).toBeVisible();
  expect(setupPage.violations).toEqual([]);

  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();

  // A framed menu item and a calendar on Home.
  admin = await playwrightRequest.newContext({ baseURL: server.baseUrl });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  const groups = (await (await admin.get("/api/admin/groups")).json()) as { id: string; key: string }[];
  const administrators = groups.find((group) => group.key === "administrators")?.id ?? "";
  const appsBase = `http://127.0.0.1:${String((apps.address() as AddressInfo).port)}`;
  expect((await admin.post("/api/admin/menu/entries", { data: { kind: "item", label: "Wiki", url: `${appsBase}/wiki`, allowGroups: [administrators] } })).status()).toBe(201);
  expect((await admin.post("/api/admin/widget-packages", { data: { data: calendarPackageBase64() } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/calendar", { data: { enabled: true } })).status()).toBe(204);
  const secret = { id: await testedSecretVia(admin, { name: "Sonarr key", service: "sonarr", credential: { type: "key", value: "csp-sonarr-key" }, allowedOrigins: [sonarr.url] }) };
  expect((await admin.post("/api/admin/widgets", { data: {
    type: "calendar", title: "Calendar", allowGroups: [administrators],
    settings: { services: [{ id: "11111111-1111-4111-8111-111111111111", name: "Sonarr", kind: "sonarr", url: sonarr.url, secretId: secret.id }] },
  } })).status()).toBe(201);

  const { page, violations } = await watchedPage(browser);
  await page.goto(`${server.baseUrl}/signin`);
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("region", { name: "Calendar" })).toBeVisible();
  await expect.poll(() => page.frames().some((frame) => frame.url().includes("/api/widget-ui/calendar/"))).toBe(true);
  const calendar = page.frames().find((frame) => frame.url().includes("/api/widget-ui/calendar/"));
  await expect(calendar?.getByRole("button", { name: "Month", exact: true }) ?? page.locator("missing")).toBeVisible();

  await page.getByRole("navigation", { name: "Navigation" }).getByRole("link", { name: "Wiki" }).click();
  // In Calomir's frame page, which frames the app.
  await expect(page.frameLocator('iframe[title="Wiki"]').frameLocator('iframe[title="Wiki"]').getByRole("heading", { name: "Wiki" })).toBeVisible();

  for (const path of SETTINGS_PAGES) {
    await page.goto(`${server.baseUrl}/settings/${path}`);
    await expect(page).toHaveURL(new RegExp(`/settings/${path}$`));
    // The page loaded (its section's tabs show; a section with one page shows none, its heading names it).
    await expect(page.getByRole("navigation", { name: "Settings sections" })).toBeVisible();
    await page.waitForLoadState("networkidle");
  }
  for (const tab of ACCOUNT_TABS) {
    await page.goto(`${server.baseUrl}/account/${tab}`);
    await page.waitForLoadState("networkidle");
  }
  expect(violations).toEqual([]);

  // The page really carries the policy, and the watcher catches violations: an injected inline script is blocked.
  // (page.evaluate itself isn't a test of this: the browser's debugging protocol may bypass the policy.)
  const home = await page.goto(`${server.baseUrl}/`);
  expect(home?.headers()["content-security-policy"]).toContain("script-src 'self'");
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "document.body.dataset.injected = 'ran';";
    document.head.append(script);
  });
  await expect.poll(() => violations.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.body.dataset["injected"])).toBeUndefined();
});
