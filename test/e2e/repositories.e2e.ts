/**
 * Purpose: Browser tests of package repositories, against a signed repository on a local https server.
 * Responsibilities: An admin adds a repository under Settings → System → Repositories (a wrong key is refused next
 *                   to nothing being saved), installs a widget from it on the widget installation page (it still
 *                   needs approving) and a theme on the themes page; a newer list offers an update.
 * Dependencies: @playwright/test, node:https, node:crypto, openssl (a throwaway certificate), fflate, ./server-process,
 *               ../support/widget-packages
 * Notes: The server process trusts the throwaway certificate through NODE_EXTRA_CA_CERTS.
 */
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, request as playwrightRequest, test, type Browser, type Page } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { writerManifest, zipPackage } from "../support/widget-packages.js";
import { pinnedContext } from "./pinned-navigation.js";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const pair = generateKeyPairSync("ed25519");
const PUBLIC_KEY = `ed25519:${pair.publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64")}`;
const files = new Map<string, Buffer>();
let repo: Server;
let indexUrl = "";
let server: ServerProcess;

test.describe.configure({ mode: "serial" });

function publish(widgetVersion: string, updatedAt: string): void {
  const widget = Buffer.from(zipPackage({ ...writerManifest(), version: widgetVersion, title: "Writer" }));
  const theme = Buffer.from(zipSync({ "theme.json": new Uint8Array(readFileSync("examples/themes/harbor.theme.json")) }));
  const entry = (bucket: string, id: string, version: string, title: string, bytes: Buffer): Record<string, unknown> => {
    const path = `${bucket}/${id}/${id}-${version}.zip`;
    files.set(`/repo/${path}`, bytes);
    return { id, version, title, description: `The ${title} package.`, path, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
  };
  const index = Buffer.from(strToU8(JSON.stringify({
    schemaVersion: 1,
    repository: { id: "test", name: "Test packages", maintainer: "Tests", updatedAt, expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString() },
    gemstones: { widgets: [entry("widgets", "writer", widgetVersion, "Writer", widget)], themes: [entry("themes", "harbor", "1.0.0", "Harbor", theme)] },
  })));
  files.set("/repo/index.json", index);
  files.set("/repo/index.json.sig", Buffer.from(sign(null, index, pair.privateKey).toString("base64")));
}

async function signIn(browser: Browser): Promise<Page> {
  const page = await (await pinnedContext(browser, { viewport: { width: 1280, height: 900 } })).newPage();
  await page.goto(server.baseUrl);
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: ADMIN.username, exact: true })).toBeVisible();
  return page;
}

test.beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "calomir-repo-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost",
    "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
  repo = createServer({ key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) }, (request, response) => {
    const file = files.get(request.url ?? "");
    response.writeHead(file === undefined ? 404 : 200).end(file);
  });
  await new Promise<void>((resolve) => { repo.listen(0, "127.0.0.1", resolve); });
  indexUrl = `https://localhost:${String((repo.address() as AddressInfo).port)}/repo/index.json`;
  publish("1.0.0", "2026-06-01T00:00:00Z");
  server = await ServerProcess.start({ NODE_EXTRA_CA_CERTS: join(dir, "cert.pem"), NO_PROXY: "localhost,127.0.0.1", no_proxy: "localhost,127.0.0.1" });
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();
});

test.afterAll(async () => {
  await server.stop();
  await new Promise((resolve) => { repo.close(resolve); });
});

test("an admin adds a repository, installs a widget and a theme from it, and updates the widget", async ({ browser }) => {
  const page = await signIn(browser);
  await page.goto(`${server.baseUrl}/settings/system/repositories`);
  const rawn = page.getByRole("row", { name: /Rawn/ });
  await expect(rawn).toContainText("Disabled");
  await expect(rawn).toContainText("Not contacted yet");
  await expect(rawn.getByRole("button", { name: "Enable Rawn" })).toBeVisible();
  await page.getByRole("button", { name: "Add repository" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Index address").fill(indexUrl);
  await dialog.getByLabel("Public key").fill("ed25519:abc");
  await dialog.getByRole("button", { name: "Check and add" }).click();
  await expect(dialog.getByText("A key looks like ed25519: followed by 44 characters.")).toBeVisible();
  const other = generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64");
  await dialog.getByLabel("Public key").fill(`ed25519:${other}`);
  await dialog.getByRole("button", { name: "Check and add" }).click();
  await expect(dialog.getByText("The repository's list isn't signed with its key.")).toBeVisible();
  await dialog.getByLabel("Public key").fill(PUBLIC_KEY);
  await dialog.getByRole("button", { name: "Check and add" }).click();
  await expect(page.getByText("Added Test packages.")).toBeVisible();
  await expect(page.getByRole("row", { name: /Test packages/ })).toContainText("1 widgets, 1 themes");

  await page.goto(`${server.baseUrl}/settings/widgets/installation`);
  const offered = page.locator(".repository-packages");
  await offered.getByRole("button", { name: "Install Writer" }).click();
  await expect(offered.getByText("Writer 1.0.0 is installed.", { exact: false })).toBeVisible();
  await expect(offered.getByText("Installed, up to date")).toBeVisible();
  await expect(page.getByRole("row", { name: /Writer/ }).first()).toBeVisible();

  await page.goto(`${server.baseUrl}/settings/appearance/themes`);
  await page.locator(".repository-packages").getByRole("button", { name: "Install Harbor" }).click();
  await expect(page.locator(".repository-packages").getByText("Harbor 1.0.0 is installed.")).toBeVisible();
  await expect(page.getByRole("row", { name: /harbor/i })).toBeVisible();

  // A newer signed list offers an update after a refresh.
  publish("1.1.0", "2026-07-01T00:00:00Z");
  await page.goto(`${server.baseUrl}/settings/system/repositories`);
  await page.getByRole("button", { name: "Refresh Test packages" }).click();
  await expect(page.getByText("Test packages is up to date.")).toBeVisible();
  await page.goto(`${server.baseUrl}/settings/widgets/installation`);
  await expect(page.locator(".repository-packages").getByText("Installed: 1.0.0")).toBeVisible();
  await page.locator(".repository-packages").getByRole("button", { name: "Update Writer" }).click();
  await expect(page.locator(".repository-packages").getByText("Writer 1.1.0 is installed.", { exact: false })).toBeVisible();
  await page.screenshot({ path: "test-results/repositories.png", fullPage: true });
});
