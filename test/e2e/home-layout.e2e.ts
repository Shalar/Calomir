/**
 * Purpose: Browser tests of how widgets share Home on a desktop, an ultrawide, a tablet and a phone.
 * Responsibilities: With widgets asking for full width (the calendar's manifest), two columns and one column (the
 *                   admin's choice), and one capped low: Home is at most 2400px wide; widths are capped at the columns
 *                   that fit; cards never overlap and are packed into the space under their neighbours; a capped
 *                   widget scrolls inside on a desktop, and on a phone folds behind "Show more" in the admin's order.
 * Dependencies: @playwright/test, ./server-process, ./layout-checks, ../support/fake-arr, ../support/secrets,
 *               ../support/widget-packages
 */
import { devices, expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { FakeArr } from "../support/fake-arr.js";
import { testedSecretVia } from "../support/secrets.js";
import { calendarPackageBase64 } from "../support/widget-packages.js";
import { layoutProblems } from "./layout-checks.js";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
/** In the admin's order: full (the manifest's), two columns, one, one capped at 160px, one. */
const WIDGETS = [
  { title: "Month", layout: {} },
  { title: "Pair", layout: { width: "wide" } },
  { title: "Single", layout: { width: "normal" } },
  { title: "Capped", layout: { width: "normal", maxHeight: 160 } },
  { title: "Another", layout: { width: "normal" } },
] as const;

let server: ServerProcess;
let sonarr: FakeArr;

async function seed(admin: APIRequestContext): Promise<void> {
  const groups = (await (await admin.get("/api/admin/groups")).json()) as { id: string; key: string }[];
  const administrators = groups.find((group) => group.key === "administrators")?.id ?? "";
  expect((await admin.post("/api/admin/widget-packages", { data: { data: calendarPackageBase64() } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/calendar", { data: { enabled: true } })).status()).toBe(204);
  const secret = await testedSecretVia(admin, { name: "Sonarr key", service: "sonarr", credential: { type: "key", value: "home-key" }, allowedOrigins: [sonarr.url] });
  for (const [index, widget] of WIDGETS.entries()) {
    const services = [{ id: `e111111${String(index)}-1111-4111-8111-111111111111`, name: "Sonarr", kind: "sonarr", url: sonarr.url, secretId: secret }];
    const answer = await admin.post("/api/admin/widgets", { data: { type: "calendar", title: widget.title, allowGroups: [administrators], settings: { services }, ...widget.layout } });
    expect(answer.status(), await answer.text()).toBe(201);
  }
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  sonarr = await FakeArr.start({ kind: "sonarr", apiKey: "home-key", tags: [], items: [] });
  server = await ServerProcess.start();
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();
  const admin = await playwrightRequest.newContext({ baseURL: server.baseUrl });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  await seed(admin);
  await admin.dispose();
});

test.afterAll(async () => {
  await server.stop();
  await sonarr.stop();
});

interface Box { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Signs in on a screen and waits for every widget to start and settle. */
async function home(browser: Browser, profile: Parameters<Browser["newContext"]>[0]): Promise<Page> {
  const page = await (await browser.newContext(profile)).newPage();
  await page.goto(server.baseUrl);
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".widget")).toHaveCount(WIDGETS.length);
  for (const widget of WIDGETS) {
    await expect(page.frameLocator(`iframe[title="${widget.title}"]`).locator("body")).not.toBeEmpty();
  }
  await page.waitForLoadState("networkidle");
  // Heights settle once each widget has reported its size; wait until two looks agree.
  let last = "";
  await expect.poll(async () => {
    const now = JSON.stringify(await cards(page));
    const same = now === last;
    last = now;
    return same;
  }, { intervals: [250] }).toBe(true);
  return page;
}

async function cards(page: Page): Promise<Record<string, Box>> {
  const result: Record<string, Box> = {};
  for (const widget of WIDGETS) {
    const box = await page.getByRole("region", { name: widget.title, exact: true }).boundingBox();
    if (box !== null) {
      result[widget.title] = { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) };
    }
  }
  return result;
}

const boardColumns = (page: Page): Promise<number> => page.locator(".widget-board").evaluate((board) => getComputedStyle(board).gridTemplateColumns.split(" ").length);
const boardWidth = async (page: Page): Promise<number> => Math.round((await page.locator(".widget-board").boundingBox())?.width ?? 0);

/** No two cards overlap, and stacked ones are at least the board's gap apart. */
function expectNoOverlap(boxes: Record<string, Box>): void {
  const list = Object.entries(boxes);
  for (const [name, a] of list) {
    for (const [other, b] of list) {
      if (name < other) {
        const apart = a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height + 15 <= b.y || b.y + b.height + 15 <= a.y;
        expect(apart, `${name} and ${other} overlap: ${JSON.stringify(a)} ${JSON.stringify(b)}`).toBe(true);
      }
    }
  }
}

test("a desktop fits several columns: full and two-column widgets span them, and cards are packed without overlapping", async ({ browser }) => {
  const page = await home(browser, { viewport: { width: 1920, height: 1080 } });
  const columns = await boardColumns(page);
  expect(columns).toBeGreaterThanOrEqual(4);
  const width = await boardWidth(page);
  const boxes = await cards(page);
  const column = (width - 16 * (columns - 1)) / columns;
  expect(Math.abs((boxes["Month"]?.width ?? 0) - width)).toBeLessThanOrEqual(1);
  expect(Math.abs((boxes["Pair"]?.width ?? 0) - (2 * column + 16))).toBeLessThanOrEqual(2);
  expect(Math.abs((boxes["Single"]?.width ?? 0) - column)).toBeLessThanOrEqual(2);
  expectNoOverlap(boxes);
  // Packed: the one-column widgets sit beside the two-column one, in the row under the full-width month.
  expect(boxes["Single"]?.y).toBe(boxes["Pair"]?.y);
  // Capped: the frame stops at 160px and scrolls inside; no "Show more" on a desktop.
  const capped = page.getByRole("region", { name: "Capped", exact: true });
  expect(Math.round((await capped.locator("iframe").boundingBox())?.height ?? 0)).toBe(160);
  await expect(capped.getByRole("button", { name: "Show more" })).toHaveCount(0);
  expect(await layoutProblems(page, false)).toEqual([]);
});

test("an ultrawide keeps Home at most 2400px wide", async ({ browser }) => {
  const page = await home(browser, { viewport: { width: 3200, height: 1200 } });
  expect(await boardWidth(page)).toBe(2400);
  expectNoOverlap(await cards(page));
});

test("a tablet held sideways has two columns: a two-column widget fills the row", async ({ browser }) => {
  const page = await home(browser, { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });
  expect(await boardColumns(page)).toBe(2);
  const width = await boardWidth(page);
  const boxes = await cards(page);
  expect(Math.abs((boxes["Pair"]?.width ?? 0) - width)).toBeLessThanOrEqual(1);
  expectNoOverlap(boxes);
  expect(await layoutProblems(page, true)).toEqual([]);
});

test("a phone shows one column in the admin's order, and folds a capped widget behind Show more", async ({ browser }) => {
  const phone = Object.fromEntries(Object.entries(devices["Pixel 7"]).filter(([key]) => key !== "defaultBrowserType"));
  const page = await home(browser, phone);
  expect(await boardColumns(page)).toBe(1);
  const width = await boardWidth(page);
  const boxes = await cards(page);
  for (const widget of WIDGETS) {
    expect(Math.abs((boxes[widget.title]?.width ?? 0) - width), widget.title).toBeLessThanOrEqual(1);
  }
  const tops = WIDGETS.map((widget) => boxes[widget.title]?.y ?? 0);
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  expectNoOverlap(boxes);

  const capped = page.getByRole("region", { name: "Capped", exact: true });
  const fold = capped.locator(".widget-frame-box");
  await expect(fold).toHaveClass(/folded/);
  expect(Math.round((await fold.boundingBox())?.height ?? 0)).toBe(160);
  const more = capped.getByRole("button", { name: "Show more" });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  expect(await layoutProblems(page, true)).toEqual([]);
  await more.click();
  await expect(fold).not.toHaveClass(/folded/);
  await expect.poll(async () => Math.round((await fold.boundingBox())?.height ?? 0)).toBeGreaterThan(160);
  await capped.getByRole("button", { name: "Show less" }).click();
  await expect(fold).toHaveClass(/folded/);
});
