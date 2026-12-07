/**
 * Purpose: Unit tests for typed secrets: the manifest's `secret` block and service pairs (and older manifests read as
 *          them), the headers a credential becomes, what an admin may store as a key, login or template, and how it's stored.
 * Dependencies: vitest, ../../src/widgets/host/widget-manifest, ../../src/widgets/host/service-credentials,
 *               ../../src/secrets/secret-schemas, ../../src/secrets/credential-codec, ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { allowsAddress, baseAddressOf, secretCreateSchema, secretUpdateSchema } from "../../src/secrets/secret-schemas.js";
import { decodeCredential, encodeCredential } from "../../src/secrets/credential-codec.js";
import { credentialPlacement } from "../../src/widgets/host/service-credentials.js";
import { legacyManifestSchema, serviceSlugOf, urlTypeOf, widgetManifestSchema } from "../../src/widgets/host/widget-manifest.js";
import { calendarManifest } from "../support/widget-packages.js";

/** The shape of a passed test a new secret carries (checked by the server, not the schema). */
const TESTED = { token: "0.x", address: "http://sonarr.lan:8989" };

function withServices(services: Record<string, unknown>): Record<string, unknown> {
  return { ...calendarManifest(), services, settings: [], actions: [] };
}

function issues(manifest: unknown): string {
  const parsed = widgetManifestSchema.safeParse(manifest);
  return parsed.success ? "" : parsed.error.issues.map((issue) => issue.message).join(" | ");
}

const feedAction = (service: string): Record<string, unknown> => ({ name: `${service}Feed`, service, method: "GET", path: "", fields: [], format: "ics" });

describe("the manifest's secret block", () => {
  it("accepts a key with a header and format, a login and a template", () => {
    const parsed = widgetManifestSchema.parse({ ...withServices({
      jellyfin: { label: "Jellyfin", url: "base", testPath: "/status", secret: { type: "key", label: "API key", help: "Dashboard → API Keys", header: "Authorization", format: "MediaBrowser Token=\"{secret}\"" } },
      transmission: { label: "Transmission", url: "base", secret: { type: "login" }, testPath: "/transmission/rpc" },
      weather: { label: "Weather", service: "open-weather", secret: { type: "template", fields: [{ label: "Location", list: true }, { label: "API key" }] } },
    }), actions: [{ name: "now", service: "weather", method: "GET", path: "", fields: [] }] });
    expect(parsed.services["jellyfin"]?.secret).toMatchObject({ type: "key", header: "Authorization", format: "MediaBrowser Token=\"{secret}\"" });
    expect(parsed.services["transmission"]?.secret.type).toBe("login");
    expect(parsed.services["weather"]?.secret).toMatchObject({ type: "template", fields: [{ label: "Location", list: true }, { label: "API key" }] });
  });

  it("refuses formats without exactly one {secret}, unprintable formats, keys without a header and mixed declarations", () => {
    expect(issues(withServices({ a: { label: "A", url: "base", testPath: "/status", secret: { type: "key", header: "X", format: "Token" } } }))).toContain("exactly once");
    expect(issues(withServices({ a: { label: "A", url: "base", testPath: "/status", secret: { type: "key", header: "X", format: "{secret}{secret}" } } }))).toContain("exactly once");
    expect(issues(withServices({ a: { label: "A", url: "base", testPath: "/status", secret: { type: "key", header: "X", format: "a\r\nb {secret}" } } }))).toContain("printable");
    expect(issues(withServices({ a: { label: "A", url: "base", testPath: "/status", secret: { type: "key" } } }))).not.toBe("");
    expect(issues(withServices({ a: { label: "A", url: "base", testPath: "/status", secret: { type: "login", header: "X" } } }))).not.toBe("");
    expect(issues(withServices({ a: { label: "A", url: "base", testPath: "/status", secret: { type: "key", header: "X" }, secretHeader: "X" } }))).not.toBe("");
    expect(issues(withServices({ a: { label: "A", secret: { type: "template" }, testPath: "/x" } }))).toContain("can't have a testPath");
    expect(issues(withServices({ a: { label: "A", url: "base", testPath: "/x", secret: { type: "template", fields: [{ label: "A", list: true }, { label: "B", list: true }] } } }))).toContain("At most one");
    expect(issues(withServices({ a: { label: "A", url: "base", testPath: "/x", service: "Not A Slug", secret: { type: "login" } } }))).toContain("lowercase");
    expect(issues(withServices({ a: { label: "A", url: "base", secret: { type: "login" } } }))).toContain("nothing to test");
  });

  it("reads older manifests' secretHeader, secretScheme, secretPlacement and address secrets as the matching secret", () => {
    const parsed = widgetManifestSchema.parse({ ...withServices({
      sonarr: { label: "Sonarr", secretHeader: "X-Api-Key", url: "base", testPath: "/status" },
      ha: { label: "HA", secretPlacement: "header", secretHeader: "Authorization", secretScheme: "Bearer", url: "base", testPath: "/status" },
      ics: { label: "Feed", secretPlacement: "url" },
      feed: { label: "Feed", secret: { type: "address", label: "Feed address" } },
    }), actions: [feedAction("ics"), feedAction("feed")] });
    expect(parsed.services["sonarr"]?.secret).toEqual({ type: "key", header: "X-Api-Key" });
    expect(parsed.services["ha"]?.secret).toEqual({ type: "key", header: "Authorization", format: "Bearer {secret}" });
    expect(parsed.services["ics"]?.secret).toEqual({ type: "template", fields: [] });
    expect(parsed.services["feed"]?.secret).toEqual({ type: "template", label: "Feed address", fields: [] });
    // A parsed manifest (as stored) parses again unchanged.
    expect(widgetManifestSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    expect(issues(withServices({ sonarr: { label: "Sonarr" , secretPlacement: "header" } }))).not.toBe("");
  });

  it("names each service's pair: its slug (the kind's name lowercased unless given) and secret type", () => {
    const parsed = widgetManifestSchema.parse({ ...withServices({
      sonarr: { label: "Sonarr", url: "base", testPath: "/s", secret: { type: "key", header: "X-Api-Key" } },
      homeAssistant: { label: "HA", url: "base", testPath: "/s", secret: { type: "key", header: "Authorization" } },
      plex: { label: "Plex", service: "plex-media-server", url: "base", testPath: "/s", secret: { type: "key", header: "X-Plex-Token" } },
    }) });
    expect(Object.entries(parsed.services).map(([name, kind]) => serviceSlugOf(name, kind))).toEqual(["sonarr", "homeassistant", "plex-media-server"]);
  });
});

const credentialHeaders = (...args: Parameters<typeof credentialPlacement>): Readonly<Record<string, string>> => credentialPlacement(...args).headers;

describe("credentialPlacement", () => {
  it("sends a key in its header, inside its format if any", () => {
    expect(credentialHeaders({ type: "key", header: "X-Api-Key" }, { type: "key", value: "abc" }, "Sonarr")).toEqual({ "X-Api-Key": "abc" });
    expect(credentialHeaders({ type: "key", header: "Authorization", format: "MediaBrowser Token=\"{secret}\"" }, { type: "key", value: "abc" }, "Jellyfin"))
      .toEqual({ Authorization: "MediaBrowser Token=\"abc\"" });
  });

  it("sends a login as HTTP Basic, and a template as no header at all", () => {
    expect(credentialHeaders({ type: "login" }, { type: "login", username: "me", password: "pä:ss" }, "T"))
      .toEqual({ Authorization: `Basic ${Buffer.from("me:pä:ss", "utf8").toString("base64")}` });
    expect(credentialHeaders({ type: "template", fields: [] }, { type: "template", address: "https://x/feed.ics", values: [] }, "Feed")).toEqual({});
  });

  it("refuses a credential of the wrong type", () => {
    expect(() => credentialHeaders({ type: "login" }, { type: "key", value: "abc" }, "T")).toThrow("different kind of secret");
  });
});

describe("secret input", () => {
  const origins = ["http://sonarr.lan:8989"];
  const create = (credential: Record<string, unknown>, extra: Record<string, unknown> = {}): ReturnType<typeof secretCreateSchema.safeParse> =>
    secretCreateSchema.safeParse({ name: "K", service: "sonarr", credential, allowedOrigins: origins, test: TESTED, ...extra });

  it("names the service it's for, as a slug", () => {
    expect(create({ type: "key", value: "abc" }).success).toBe(true);
    expect(create({ type: "key", value: "abc" }, { service: "Sonarr" }).success).toBe(false);
    expect(create({ type: "key", value: "abc" }, { service: undefined }).success).toBe(false);
  });

  it("refuses values that could break out of a header", () => {
    expect(create({ type: "key", value: "abc\r\nX-Evil: 1" }).success).toBe(false);
    expect(create({ type: "login", username: "a:b", password: "p" }).success).toBe(false);
    expect(create({ type: "login", username: "a", password: "p\n" }).success).toBe(false);
    expect(create({ type: "template", address: "https://x/{1}", values: ["a\nb"] }).success).toBe(false);
  });

  it("takes a template: an http(s) address, one value per field, at most one list of distinct values", () => {
    expect(create({ type: "template", address: " https://cal.example/feed.ics?token=1 " }).data?.credential).toEqual({ type: "template", address: "https://cal.example/feed.ics?token=1", values: [] });
    expect(create({ type: "template", address: "ftp://x/feed" }).success).toBe(false);
    expect(create({ type: "template", address: "https://w/{1}?k={2}", values: [["Berlin", "Oslo"], "key"] }).success).toBe(true);
    expect(create({ type: "template", address: "https://w/{1}", values: [["Berlin", "Berlin"]] }).success).toBe(false);
    expect(create({ type: "template", address: "https://w/{1}/{2}", values: [["a"], ["b"]] }).success).toBe(false);
  });

  it("keeps a secret's type on update", () => {
    expect(secretUpdateSchema.safeParse({ type: "login", name: "L", description: "", allowedOrigins: origins }).success).toBe(true);
    expect(secretUpdateSchema.safeParse({ type: "login", name: "L", description: "", allowedOrigins: origins, credential: { type: "login", username: "a", password: "b" } }).success).toBe(true);
    expect(secretUpdateSchema.safeParse({ type: "login", name: "L", description: "", allowedOrigins: origins, credential: { type: "key", value: "a" } }).success).toBe(false);
  });
});

describe("how a credential is stored", () => {
  it("keeps a template's list apart, in plain, and fills the entry's choice back in", () => {
    const encoded = encodeCredential({ type: "template", address: "HTTPS://W.example:443/{1}?appid={2}", values: [["Berlin", "Oslo"], "key"] });
    expect(encoded.choices).toEqual(["Berlin", "Oslo"]);
    expect(encoded.origin).toBe("https://w.example");
    expect(encoded.plain).not.toContain("Berlin");
    expect(decodeCredential("template", encoded.plain, encoded.choices, "Oslo", "W")).toEqual({ type: "template", address: "https://w.example/{1}?appid={2}", values: ["Oslo", "key"] });
    expect(() => decodeCredential("template", encoded.plain, encoded.choices, "Paris", "W")).toThrow("Choose one");
    expect(() => decodeCredential("template", encoded.plain, encoded.choices, undefined, "W")).toThrow("Choose one");
  });

  it("reads an address stored before templates as a template with no fields", () => {
    expect(decodeCredential("template", "https://cal.example/feed.ics?token=1", null, undefined, "F")).toEqual({ type: "template", address: "https://cal.example/feed.ics?token=1", values: [] });
  });

  it("refuses a template address whose tags could change the server, or that leaves out a field", () => {
    for (const bad of ["https://{1}.example/x", "https://w.example{1}", "https://w.example/{1}#x", "https://w.example/{1}"]) {
      expect(() => encodeCredential({ type: "template", address: bad, values: ["a", "b"] })).toThrow();
    }
  });
});

describe("a secret's base addresses", () => {
  it("are stored without a trailing slash, path included", () => {
    expect(baseAddressOf("http://host:8989/")).toBe("http://host:8989");
    expect(baseAddressOf("HTTP://Host/sonarr/")).toBe("http://host/sonarr");
    const parsed = secretCreateSchema.parse({ name: "HA", service: "homeassistant", credential: { type: "key", value: "t" }, allowedOrigins: ["https://ha.lan:8123/api/calendars/calendar.family"], test: TESTED });
    expect(parsed.allowedOrigins).toEqual(["https://ha.lan:8123/api/calendars/calendar.family"]);
  });

  it("refuse queries, fragments and credentials", () => {
    for (const bad of ["http://host/x?a=1", "http://host/#x", "http://u:p@host", "ftp://host"]) {
      expect(secretCreateSchema.safeParse({ name: "k", service: "s", credential: { type: "key", value: "t" }, allowedOrigins: [bad], test: TESTED }).success).toBe(false);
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

  it("is declared per service: a base address or a full one (a template's is full unless it says base)", () => {
    const parsed = widgetManifestSchema.parse(manifest({
      sonarr: { label: "Sonarr", secret: { type: "key", header: "X-Api-Key" }, url: "base" },
      ha: { label: "HA", secret: { type: "key", header: "Authorization", format: "Bearer {secret}" }, url: "full" },
      feed: { label: "Feed", secret: { type: "template" } },
      bot: { label: "Bot", secret: { type: "template", fields: [{ label: "Token" }] }, url: "base", testPath: "/getMe" },
    }, [action("tags", "sonarr", "/api/v3/tag"), action("events", "ha", ""), { ...action("feed", "feed", ""), format: "ics" }]));
    expect(Object.fromEntries(Object.entries(parsed.services).map(([name, kind]) => [name, urlTypeOf(kind)]))).toEqual({ sonarr: "base", ha: "full", feed: "full", bot: "base" });
  });

  it("is required, and worked out from the actions' paths only when reading stored older packages for upgrades", () => {
    expect(issues(manifest({ sonarr: { label: "Sonarr", secret: { type: "key", header: "X-Api-Key" } } }, [action("tags", "sonarr", "/api/v3/tag")])))
      .toContain('must say which address it takes');
    const parsed = legacyManifestSchema.parse(manifest({
      sonarr: { label: "Sonarr", secret: { type: "key", header: "X-Api-Key" } },
      ha: { label: "HA", secretHeader: "Authorization", secretScheme: "Bearer" },
      feed: { label: "Feed", secretPlacement: "url" },
    }, [action("tags", "sonarr", "/api/v3/tag"), action("events", "ha", ""), { ...action("feed", "feed", ""), format: "ics" }]));
    expect(Object.fromEntries(Object.entries(parsed.services).map(([name, kind]) => [name, urlTypeOf(kind)]))).toEqual({ sonarr: "base", ha: "full", feed: "full" });
  });

  it("refuses a full address with paths added, or with a testPath", () => {
    expect(issues(manifest({ ha: { label: "HA", secret: { type: "key", header: "Authorization" }, url: "full" } }, [action("events", "ha", "/api/x")])))
      .toContain("reads its full address as it is");
    expect(issues(manifest({ ha: { label: "HA", secret: { type: "key", header: "Authorization" }, url: "full", testPath: "/api/" } }, [action("events", "ha", "")])))
      .toContain("can't have a testPath");
    expect(issues(manifest({ feed: { label: "Feed", secret: { type: "template" } } }, [{ ...action("feed", "feed", "/x"), format: "ics" }])))
      .toContain("reads its full address as it is");
  });
});
