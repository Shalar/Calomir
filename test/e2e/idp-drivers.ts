/**
 * Purpose: Drives the real identity providers from docker-compose.oidc.yml in browser tests.
 * Responsibilities: Per provider: dashboard provider settings, filling in its sign-in page, changing a user's
 *                   group membership through its admin API, and stopping/starting its container.
 * Public APIs: IdpDriver, KEYCLOAK, AUTHENTIK, IDP_USERS
 * Dependencies: @playwright/test, node:child_process
 * Notes: Credentials here are the test-only ones in test/docker/oidc. Group names: calomir-ops, calomir-admins.
 */
import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";

export const IDP_USERS = {
  alice: { username: "alice", password: "alice-password-123" },
  boss: { username: "boss", password: "boss-password-123" },
} as const;

export interface IdpDriver {
  readonly slug: string;
  readonly displayName: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly scopes: string;
  readonly service: string;
  readonly readyUrl: string;
  fillSignIn(page: Page, user: { readonly username: string; readonly password: string }): Promise<void>;
  setGroupMembership(username: string, group: string, member: boolean): Promise<void>;
}

async function json(response: Response): Promise<unknown> {
  if (!response.ok) {
    throw new Error(`${response.url} answered ${String(response.status)}: ${await response.text()}`);
  }
  return response.status === 204 ? undefined : response.json();
}

const KEYCLOAK_BASE = "http://127.0.0.1:18180";

export const KEYCLOAK: IdpDriver = {
  slug: "keycloak",
  displayName: "Keycloak",
  issuer: `${KEYCLOAK_BASE}/realms/calomir`,
  clientId: "calomir",
  clientSecret: "calomir-keycloak-secret",
  scopes: "openid profile email",
  service: "keycloak",
  readyUrl: `${KEYCLOAK_BASE}/realms/calomir/.well-known/openid-configuration`,
  async fillSignIn(page, user) {
    await page.locator("#username").fill(user.username);
    await page.locator("#password").fill(user.password);
    await page.locator("#kc-login").click();
  },
  async setGroupMembership(username, group, member) {
    const token = (await json(await fetch(`${KEYCLOAK_BASE}/realms/master/protocol/openid-connect/token`, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", username: "admin", password: "keycloak_admin_pw" }),
    })) as { access_token: string }).access_token;
    const headers = { authorization: `Bearer ${token}` };
    const admin = `${KEYCLOAK_BASE}/admin/realms/calomir`;
    const users = (await json(await fetch(`${admin}/users?exact=true&username=${encodeURIComponent(username)}`, { headers }))) as { id: string }[];
    const groups = (await json(await fetch(`${admin}/groups?exact=true&search=${encodeURIComponent(group)}`, { headers }))) as { id: string; name: string }[];
    const userId = users[0]?.id ?? "";
    const groupId = groups.find((entry) => entry.name === group)?.id ?? "";
    await json(await fetch(`${admin}/users/${userId}/groups/${groupId}`, { method: member ? "PUT" : "DELETE", headers }));
  },
};

const AUTHENTIK_BASE = "http://127.0.0.1:18190";
const AUTHENTIK_HEADERS = { authorization: "Bearer calomir-test-authentik-api-token", "content-type": "application/json" };

export const AUTHENTIK: IdpDriver = {
  slug: "authentik",
  displayName: "Authentik",
  issuer: `${AUTHENTIK_BASE}/application/o/calomir/`,
  clientId: "calomir",
  clientSecret: "calomir-authentik-secret",
  // Authentik only issues refresh tokens for offline_access; its profile scope carries the groups claim.
  scopes: "openid profile email offline_access",
  service: "authentik-server",
  readyUrl: `${AUTHENTIK_BASE}/application/o/calomir/.well-known/openid-configuration`,
  async fillSignIn(page, user) {
    // Authentik's flow UI is web components; Playwright's CSS locators pierce their open shadow roots.
    // Identification and password are separate stages in the default flow.
    await page.locator('input[name="uidField"]').fill(user.username);
    await page.locator('button[type="submit"]').first().click();
    const password = page.getByRole("textbox", { name: "Password" });
    await password.fill(user.password);
    await page.getByRole("button", { name: "Continue" }).click();
  },
  async setGroupMembership(username, group, member) {
    const users = (await json(await fetch(`${AUTHENTIK_BASE}/api/v3/core/users/?username=${encodeURIComponent(username)}`, { headers: AUTHENTIK_HEADERS }))) as { results: { pk: number }[] };
    const groups = (await json(await fetch(`${AUTHENTIK_BASE}/api/v3/core/groups/?name=${encodeURIComponent(group)}`, { headers: AUTHENTIK_HEADERS }))) as { results: { pk: string }[] };
    const userPk = users.results[0]?.pk ?? 0;
    const groupPk = groups.results[0]?.pk ?? "";
    await json(await fetch(`${AUTHENTIK_BASE}/api/v3/core/groups/${groupPk}/${member ? "add_user" : "remove_user"}/`, {
      method: "POST",
      headers: AUTHENTIK_HEADERS,
      body: JSON.stringify({ pk: userPk }),
    }));
  },
};

export function composeService(action: "stop" | "start", service: string): void {
  execFileSync("docker", ["compose", "-f", "docker-compose.oidc.yml", action, service], { stdio: "ignore" });
}

export async function waitUntilReady(url: string, timeoutMs = 180_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) {
        return;
      }
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`${url} did not become ready`);
}
