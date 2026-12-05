/**
 * Purpose: Unit tests for typed secrets: the manifest's `secret` block (and older manifests read as one), the headers
 *          a credential becomes, and what an admin may store as a key, login or private address.
 * Dependencies: vitest, ../../src/widgets/host/widget-manifest, ../../src/widgets/host/service-credentials,
 *               ../../src/secrets/secret-schemas, ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { allowsAddress, baseAddressOf, secretCreateSchema, secretUpdateSchema } from "../../src/secrets/secret-schemas.js";
import { credentialPlacement } from "../../src/widgets/host/service-credentials.js";
import { legacyManifestSchema, urlTypeOf, widgetManifestSchema } from "../../src/widgets/host/widget-manifest.js";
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
      jellyfin: { label: "Jellyfin", url: "base", secret: { type: "key", label: "API key", help: "Dashboard → API Keys", header: "Authorization", format: "MediaBrowser Token=\"{secret}\"" } },
      transmission: { label: "Transmission", url: "base", secret: { type: "login" }, testPath: "/transmission/rpc" },
      feed: { label: "Feed", secret: { type: "address" } },
    }));
    expect(parsed.services["jellyfin"]?.secret).toMatchObject({ type: "key", header: "Authorization", format: "MediaBrowser Token=\"{secret}\"" });
    expect(parsed.services["transmission"]?.secret.type).toBe("login");
    expect(parsed.services["feed"]?.secret.type).toBe("address");
  });

  it("refuses formats without exactly one {secret}, unprintable formats, keys without a header and mixed declarations", () => {
    expect(issues(withServices({ a: { label: "A", url: "base", secret: { type: "key", header: "X", format: "Token" } } }))).toContain("exactly once");
    expect(issues(withServices({ a: { label: "A", url: "base", secret: { type: "key", header: "X", format: "{secret}{secret}" } } }))).toContain("exactly once");
    expect(issues(withServices({ a: { label: "A", url: "base", secret: { type: "key", header: "X", format: "a\r\nb {secret}" } } }))).toContain("printable");
    expect(issues(withServices({ a: { label: "A", url: "base", secret: { type: "key" } } }))).not.toBe("");
    expect(issues(withServices({ a: { label: "A", url: "base", secret: { type: "login", header: "X" } } }))).not.toBe("");
    expect(issues(withServices({ a: { label: "A", url: "base", secret: { type: "key", header: "X" }, secretHeader: "X" } }))).not.toBe("");
    expect(issues(withServices({ a: { label: "A", secret: { type: "address" }, testPath: "/x" } }))).toContain("can't have a testPath");
  });

  it("reads older manifests' secretHeader, secretScheme and secretPlacement as the matching secret", () => {
    const parsed = widgetManifestSchema.parse(withServices({
      sonarr: { label: "Sonarr", secretHeader: "X-Api-Key", url: "base" },
      ha: { label: "HA", secretPlacement: "header", secretHeader: "Authorization", secretScheme: "Bearer", url: "full" },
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

describe("a secret's base addresses", () => {
  it("are stored without a trailing slash, path included", () => {
    expect(baseAddressOf("http://host:8989/")).toBe("http://host:8989");
    expect(baseAddressOf("HTTP://Host/sonarr/")).toBe("http://host/sonarr");
    const parsed = secretCreateSchema.parse({ type: "key", name: "HA", value: "t", allowedOrigins: ["https://ha.lan:8123/api/calendars/calendar.family"] });
    expect(parsed.type === "address" ? [] : parsed.allowedOrigins).toEqual(["https://ha.lan:8123/api/calendars/calendar.family"]);
  });

  it("refuse queries, fragments and credentials", () => {
    for (const bad of ["http://host/x?a=1", "http://host/#x", "http://u:p@host", "ftp://host"]) {
      expect(secretCreateSchema.safeParse({ type: "key", name: "k", value: "t", allowedOrigins: [bad] }).success).toBe(false);
    }
  });

  it("allow exactly their own addresses, a trailing slash aside", () => {
    const bases = ["http://host/sonarr", "https://ha.lan:8123/api/calendars/calendar.family", "http://host:8989"];
    expect(allowsAddress(bases, "http://host/sonarr")).toBe(true);
    expect(allowsAddress(bases, "http://host/sonarr/")).toBe(true);
    expect(allowsAddress(bases, "https://ha.lan:8123/api/calendars/calendar.family")).toBe(true);
    expect(allowsAddress(bases, "http://host:8989/")).toBe(true);
    expect(allowsAddress(bases, "http://host/sonarr/api")).toBe(false);
    expect(allowsAddress(bases, "http://host:8989/anything")).toBe(false);
    expect(allowsAddress(bases, "http://host/sonarr-other")).toBe(false);
    expect(allowsAddress(bases, "https://host/sonarr")).toBe(false);
    expect(allowsAddress(bases, "https://ha.lan:8123/api/calendars/calendar.work")).toBe(false);
    expect(allowsAddress(bases, "not a url")).toBe(false);
  });
});

describe("the address each service takes", () => {
  const action = (name: string, service: string, path: string): Record<string, unknown> => ({ name, service, method: "GET", path, fields: [] });
  const manifest = (services: Record<string, unknown>, actions: Record<string, unknown>[]): Record<string, unknown> => ({ ...calendarManifest(), services, settings: [], actions });

  it("is declared per service: a base address, a full one, or the secret itself", () => {
    const parsed = widgetManifestSchema.parse(manifest({
      sonarr: { label: "Sonarr", secret: { type: "key", header: "X-Api-Key" }, url: "base" },
      ha: { label: "HA", secret: { type: "key", header: "Authorization", format: "Bearer {secret}" }, url: "full" },
      feed: { label: "Feed", secret: { type: "address" } },
    }, [action("tags", "sonarr", "/api/v3/tag"), action("events", "ha", ""), { ...action("feed", "feed", "/"), format: "ics" }]));
    expect(Object.fromEntries(Object.entries(parsed.services).map(([name, kind]) => [name, urlTypeOf(kind)]))).toEqual({ sonarr: "base", ha: "full", feed: "secret" });
  });

  it("is required, and worked out from the actions' paths only when reading stored older packages for upgrades", () => {
    expect(issues(manifest({ sonarr: { label: "Sonarr", secret: { type: "key", header: "X-Api-Key" } } }, [action("tags", "sonarr", "/api/v3/tag")])))
      .toContain('must say which address it takes');
    const parsed = legacyManifestSchema.parse(manifest({
      sonarr: { label: "Sonarr", secret: { type: "key", header: "X-Api-Key" } },
      ha: { label: "HA", secretHeader: "Authorization", secretScheme: "Bearer" },
      feed: { label: "Feed", secretPlacement: "url" },
    }, [action("tags", "sonarr", "/api/v3/tag"), action("events", "ha", ""), { ...action("feed", "feed", "/"), format: "ics" }]));
    expect(Object.fromEntries(Object.entries(parsed.services).map(([name, kind]) => [name, urlTypeOf(kind)]))).toEqual({ sonarr: "base", ha: "full", feed: "secret" });
  });

  it("refuses a full address with paths added, and a declared one where the secret is the address", () => {
    expect(issues(manifest({ ha: { label: "HA", secret: { type: "key", header: "Authorization" }, url: "full" } }, [action("events", "ha", "/api/x")])))
      .toContain("reads its full address as it is");
    expect(issues(manifest({ ha: { label: "HA", secret: { type: "key", header: "Authorization" }, url: "full", testPath: "/api/" } }, [action("events", "ha", "")])))
      .toContain("can't have a testPath");
    expect(issues(manifest({ feed: { label: "Feed", secret: { type: "address" }, url: "base" } }, [{ ...action("feed", "feed", "/"), format: "ics" }])))
      .toContain("doesn't declare a url type");
  });
});
