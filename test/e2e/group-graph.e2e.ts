/**
 * Purpose: Browser test of the experimental groups graph (CALOMIR_EXPERIMENTAL_GROUP_GRAPH=true).
 * Responsibilities: With the variable on, the Groups screen offers Graph; the graph shows inheritance, highlights a
 *                   group's line, moves along it by keyboard and opens a group. settings.e2e.ts checks it's hidden
 *                   by default, and tests the outline.
 * Dependencies: @playwright/test, ./server-process, ./pinned-navigation
 */
import { expect, request as playwrightRequest, test, type Browser, type Page } from "@playwright/test";
import { pinnedContext } from "./pinned-navigation.js";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
let server: ServerProcess;

async function signIn(browser: Browser): Promise<Page> {
  const context = await pinnedContext(browser, { locale: "en-US", viewport: { width: 1280, height: 900 } });
  expect((await context.request.post(`${server.baseUrl}/api/auth/login`, { data: ADMIN })).status()).toBe(200);
  return context.newPage();
}

test.beforeAll(async () => {
  server = await ServerProcess.start({ CALOMIR_EXPERIMENTAL_GROUP_GRAPH: "true" });
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();
});

test.afterAll(async () => {
  await server.stop();
});

test("the groups graph shows inheritance, highlights a group's line, and opens it", async ({ browser }) => {
  const page = await signIn(browser);
  const make = async (key: string, name: string): Promise<string> => ((await (await page.request.post(`${server.baseUrl}/api/admin/groups`, { data: { key, name } })).json()) as { id: string }).id;
  const staff = await make("staff", "Staff");
  const ops = await make("ops", "Ops");
  await make("loners", "Loners");
  expect((await page.request.put(`${server.baseUrl}/api/admin/groups/${ops}/parents/${staff}`, { data: {} })).status()).toBe(204);

  await page.goto(`${server.baseUrl}/settings/people/groups`);
  await page.getByRole("button", { name: "Graph" }).click();
  const graph = page.getByRole("group", { name: "Group inheritance" });
  const opsBox = graph.getByRole("button", { name: /^Ops: .*Inherits from Staff\./ });
  await expect(opsBox).toBeVisible();
  await opsBox.click();
  // Ops and what it inherits from stay lit; unrelated groups fade.
  await expect(graph.getByRole("button", { name: /^Loners:/ })).toHaveClass(/faded/);
  await expect(graph.getByRole("button", { name: /^Staff:/ })).not.toHaveClass(/faded/);
  await opsBox.press("ArrowUp");
  await expect(graph.getByRole("button", { name: /^Staff:/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`group=${staff}`));
  await expect(page.getByRole("heading", { name: "Staff", level: 2 })).toBeVisible();
});
