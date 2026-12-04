/**
 * Purpose: Unit tests for typed secrets: the manifest's `secret` block (and older manifests read as one), the headers
 *          a credential becomes, and what an admin may store as a key, login or private address.
 * Dependencies: vitest, ../../src/widgets/host/widget-manifest, ../../src/widgets/host/service-credentials,
 *               ../../src/secrets/secret-schemas, ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { secretCreateSchema, secretUpdateSchema } from "../../src/secrets/secret-schemas.js";
import { credentialPlacement } from "../../src/widgets/host/service-credentials.js";
import { widgetManifestSchema } from "../../src/widgets/host/widget-manifest.js";
import { calendarManifest } from "../support/widget-packages.js";

function withServices(services: Record<string, unknown>): Record<string, unknown> {
  return { ...calendarManifest(), services, settings: [], actions: [] };
}

function issues(manifest: unknown): string {
  const parsed = widgetManifestSchema.safeParse(manifest);
  return parsed.success ? "" : parsed.error.issues.map((issue) => issue.message).join(" | ");
}

describe("the manifest's secret block", () => {
  it("accepts a key with a header and format, a login and a private address", () => {
    const parsed = widgetManifestSchema.parse(withServices({
      jellyfin: { label: "Jellyfin", secret: { type: "key", label: "API key", help: "Dashboard → API Keys", header: "Authorization", format: "MediaBrowser Token=\"{secret}\"" } },
      transmission: { label: "Transmission", secret: { type: "login" }, testPath: "/transmission/rpc" },
      feed: { label: "Feed", secret: { type: "address" } },
    }));
    expect(parsed.services["jellyfin"]?.secret).toMatchObject({ type: "key", header: "Authorization", format: "MediaBrowser Token=\"{secret}\"" });
    expect(parsed.services["transmission"]?.secret.type).toBe("login");
    expect(parsed.services["feed"]?.secret.type).toBe("address");
  });

  it("refuses formats without exactly one {secret}, unprintable formats, keys without a header and mixed declarations", () => {
    expect(issues(withServices({ a: { label: "A", secret: { type: "key", header: "X", format: "Token" } } }))).toContain("exactly once");
    expect(issues(withServices({ a: { label: "A", secret: { type: "key", header: "X", format: "{secret}{secret}" } } }))).toContain("exactly once");
    expect(issues(withServices({ a: { label: "A", secret: { type: "key", header: "X", format: "a\r\nb {secret}" } } }))).toContain("printable");
    expect(issues(withServices({ a: { label: "A", secret: { type: "key" } } }))).not.toBe("");
    expect(issues(withServices({ a: { label: "A", secret: { type: "login", header: "X" } } }))).not.toBe("");
    expect(issues(withServices({ a: { label: "A", secret: { type: "key", header: "X" }, secretHeader: "X" } }))).not.toBe("");
    expect(issues(withServices({ a: { label: "A", secret: { type: "address" }, testPath: "/x" } }))).toContain("can't have a testPath");
  });

  it("reads older manifests' secretHeader, secretScheme and secretPlacement as the matching secret", () => {
    const parsed = widgetManifestSchema.parse(withServices({
      sonarr: { label: "Sonarr", secretHeader: "X-Api-Key" },
      ha: { label: "HA", secretPlacement: "header", secretHeader: "Authorization", secretScheme: "Bearer" },
      ics: { label: "Feed", secretPlacement: "url" },
    }));
    expect(parsed.services["sonarr"]?.secret).toEqual({ type: "key", header: "X-Api-Key" });
    expect(parsed.services["ha"]?.secret).toEqual({ type: "key", header: "Authorization", format: "Bearer {secret}" });
    expect(parsed.services["ics"]?.secret).toEqual({ type: "address" });
    // A parsed manifest (as stored) parses again unchanged.
    expect(widgetManifestSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    expect(issues(withServices({ sonarr: { label: "Sonarr" , secretPlacement: "header" } }))).not.toBe("");
  });
});

const credentialHeaders = (...args: Parameters<typeof credentialPlacement>): Readonly<Record<string, string>> => credentialPlacement(...args).headers;

describe("credentialPlacement", () => {
  it("sends a key in its header, inside its format if any", () => {
    expect(credentialHeaders({ type: "key", header: "X-Api-Key" }, { type: "key", value: "abc" }, "Sonarr")).toEqual({ "X-Api-Key": "abc" });
    expect(credentialHeaders({ type: "key", header: "Authorization", format: "MediaBrowser Token=\"{secret}\"" }, { type: "key", value: "abc" }, "Jellyfin"))
      .toEqual({ Authorization: "MediaBrowser Token=\"abc\"" });
  });

  it("sends a login as HTTP Basic, and an address as no header at all", () => {
    expect(credentialHeaders({ type: "login" }, { type: "login", username: "me", password: "pä:ss" }, "T"))
      .toEqual({ Authorization: `Basic ${Buffer.from("me:pä:ss", "utf8").toString("base64")}` });
    expect(credentialHeaders({ type: "address" }, { type: "address", address: "https://x/feed.ics" }, "Feed")).toEqual({});
  });

  it("refuses a credential of the wrong type", () => {
    expect(() => credentialHeaders({ type: "login" }, { type: "key", value: "abc" }, "T")).toThrow("different kind of secret");
  });
});

describe("secret input", () => {
  const origins = ["http://sonarr.lan:8989"];

  it("adds a key when no type is given, as before types existed", () => {
    expect(secretCreateSchema.parse({ name: "K", value: "abc", allowedOrigins: origins })).toMatchObject({ type: "key", value: "abc" });
  });

  it("refuses values that could break out of a header", () => {
    expect(secretCreateSchema.safeParse({ type: "key", name: "K", value: "abc\r\nX-Evil: 1", allowedOrigins: origins }).success).toBe(false);
    expect(secretCreateSchema.safeParse({ type: "login", name: "L", username: "a:b", password: "p", allowedOrigins: origins }).success).toBe(false);
    expect(secretCreateSchema.safeParse({ type: "login", name: "L", username: "a", password: "p\n", allowedOrigins: origins }).success).toBe(false);
  });

  it("takes a private address without allowed origins, and only an http(s) one", () => {
    expect(secretCreateSchema.parse({ type: "address", name: "F", address: " https://cal.example/feed.ics?token=1 " })).toMatchObject({ address: "https://cal.example/feed.ics?token=1" });
    expect(secretCreateSchema.safeParse({ type: "address", name: "F", address: "ftp://x/feed" }).success).toBe(false);
    expect(secretCreateSchema.safeParse({ type: "address", name: "F", address: "https://x/feed", allowedOrigins: origins }).success).toBe(false);
  });

  it("changes a login's username and password together or not at all", () => {
    expect(secretUpdateSchema.safeParse({ type: "login", name: "L", description: "", allowedOrigins: origins }).success).toBe(true);
    expect(secretUpdateSchema.safeParse({ type: "login", name: "L", description: "", allowedOrigins: origins, username: "a", password: "b" }).success).toBe(true);
    expect(secretUpdateSchema.safeParse({ type: "login", name: "L", description: "", allowedOrigins: origins, username: "a" }).success).toBe(false);
  });
});
