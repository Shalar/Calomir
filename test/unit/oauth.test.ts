/**
 * Purpose: Unit tests for OAuth's pure parts: PKCE, the authorize address, the manifest's oauth (https only, loopback
 *          http allowed; an authorize or device endpoint), and that `oauth` goes with signInFlow "oauth".
 * Dependencies: vitest, node:crypto, ../../src/widgets/host (oauth, widget-manifest), ../support/widget-packages
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { authorizeAddress, oauthSchema, pkcePair } from "../../src/widgets/host/oauth.js";
import { widgetManifestSchema } from "../../src/widgets/host/widget-manifest.js";
import { calendarManifest } from "../support/widget-packages.js";

describe("OAuth", () => {
  it("makes a PKCE pair whose challenge is the verifier's SHA-256", () => {
    const { verifier, challenge } = pkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
    expect(pkcePair().verifier).not.toBe(verifier);
  });

  it("builds the authorize address with the client, scopes, state and PKCE, the fixed parameters unable to replace them", () => {
    const spec = oauthSchema.parse({ authorizeUrl: "https://accounts.example.com/o/auth?prompt=consent", tokenUrl: "https://accounts.example.com/token", scopes: ["calendar.read", "openid"], authorizeParams: { access_type: "offline", client_id: "evil" } });
    const url = new URL(authorizeAddress(spec, { clientId: "app", clientSecret: "hidden" }, "https://dash.example.com/api/oauth/callback", "st", "ch"));
    expect(Object.fromEntries(url.searchParams)).toEqual({ prompt: "consent", access_type: "offline", response_type: "code", client_id: "app", redirect_uri: "https://dash.example.com/api/oauth/callback", state: "st", code_challenge: "ch", code_challenge_method: "S256", scope: "calendar.read openid" });
    expect(url.toString()).not.toContain("hidden");
  });

  it("takes https endpoints (http only on loopback) and needs a way to sign in", () => {
    const ok = (value: unknown): boolean => oauthSchema.safeParse(value).success;
    expect(ok({ authorizeUrl: "https://a.example/auth", tokenUrl: "https://a.example/token" })).toBe(true);
    expect(ok({ deviceUrl: "http://127.0.0.1:8080/device", tokenUrl: "http://localhost/token" })).toBe(true);
    expect(ok({ authorizeUrl: "http://a.example/auth", tokenUrl: "https://a.example/token" })).toBe(false);
    expect(ok({ authorizeUrl: "https://user:pw@a.example/auth", tokenUrl: "https://a.example/token" })).toBe(false);
    expect(ok({ tokenUrl: "https://a.example/token" })).toBe(false);
    expect(ok({ deviceUrl: "https://a.example/d", tokenUrl: "https://a.example/token", scopes: ["has space"] })).toBe(false);
  });

  it("goes with the sign-in flow oauth in a manifest, and only there", () => {
    const service = { label: "Tasks", url: "base", userSignIn: true, testPath: "/me", secret: { type: "key", header: "Authorization", format: "Bearer {secret}" } };
    const oauth = { deviceUrl: "https://a.example/d", tokenUrl: "https://a.example/t" };
    const manifest = (tasks: Record<string, unknown>): unknown => ({ ...calendarManifest(), services: { tasks }, settings: [], ui: { entry: "index.html" }, actions: [] });
    const issues = (value: unknown): string => widgetManifestSchema.safeParse(value).error?.issues.map((issue) => issue.message).join(" ") ?? "";
    expect(issues(manifest({ ...service, signInFlow: "oauth", oauth }))).toBe("");
    expect(issues(manifest({ ...service, signInFlow: "oauth" }))).toContain("exactly when");
    expect(issues(manifest({ ...service, oauth }))).toContain("exactly when");
  });
});
