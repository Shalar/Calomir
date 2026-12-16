/**
 * Purpose: Unit tests for service entries and the links a widget may open: the per-kind entry schema (a secret
 *          always, and a template list's choice), the manifest rules, and allowedLink.
 * Dependencies: vitest, ../../src/widgets/host (widget-manifest, widget-links), ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { allowedLink } from "../../src/widgets/host/widget-links.js";
import { settingsSchemaFor, widgetManifestSchema, type ServiceEntry } from "../../src/widgets/host/widget-manifest.js";
import { calendarManifest } from "../support/widget-packages.js";

function manifest(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...calendarManifest(),
    services: { weather: { label: "Open-Meteo", url: "base", testPath: "/v1/forecast", secret: { type: "template", fields: [{ label: "Location", list: true }] } }, sonarr: { label: "Sonarr", url: "base", testPath: "/status", secret: { type: "key", header: "X-Api-Key" } } },
    settings: [{ type: "services", key: "services", label: "Services", kinds: ["weather", "sonarr"], min: 0, max: 5 }],
    ui: { entry: "index.html" },
    actions: [],
    ...extra,
  };
}

const entry = (kind: string, secretId?: string): Record<string, unknown> => ({
  id: kind === "weather" ? "11111111-1111-4111-8111-111111111111" : "22222222-2222-4222-8222-222222222222",
  name: kind, kind, url: kind === "weather" ? "https://api.open-meteo.com" : "http://sonarr.lan:8989", ...(secretId === undefined ? {} : { secretId }),
});
const SECRET = "33333333-3333-4333-8333-333333333333";

describe("service entries", () => {
  const schema = settingsSchemaFor(widgetManifestSchema.parse(manifest()));

  it("always take a secret, and a template with a list also the value chosen from it", () => {
    expect(schema.safeParse({ services: [{ ...entry("weather", SECRET), choice: "Berlin" }, entry("sonarr", SECRET)] }).success).toBe(true);
    expect(schema.safeParse({ services: [entry("weather", SECRET)] }).success).toBe(false);
    expect(schema.safeParse({ services: [{ ...entry("sonarr", SECRET), choice: "Berlin" }] }).success).toBe(false);
    const missing = schema.safeParse({ services: [entry("sonarr")] });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0]?.path).toEqual(["services", 0, "secretId"]);
  });
});

describe("links a widget may open", () => {
  it("must be https prefixes ending in /", () => {
    expect(widgetManifestSchema.safeParse(manifest({ links: ["https://www.imdb.com/title/"] })).success).toBe(true);
    for (const bad of ["http://www.imdb.com/", "https://www.imdb.com", "https://u:p@imdb.com/", "https://imdb.com/?q=", "javascript:alert(1)//", "https://IMDB.com/"]) {
      expect(widgetManifestSchema.safeParse(manifest({ links: [bad] })).success, bad).toBe(false);
    }
  });

  const parsed = widgetManifestSchema.parse(manifest({ links: ["https://www.imdb.com/title/"] }));
  const entries = [entry("weather", SECRET), entry("sonarr", SECRET)] as unknown as ServiceEntry[];

  it("allows the services' own origins and the declared prefixes", () => {
    expect(allowedLink(parsed, entries, "http://sonarr.lan:8989/series/the-show")).toBe("http://sonarr.lan:8989/series/the-show");
    expect(allowedLink(parsed, entries, "https://api.open-meteo.com/v1/forecast")).toBe("https://api.open-meteo.com/v1/forecast");
    expect(allowedLink(parsed, entries, "https://www.imdb.com/title/tt0111161/")).toBe("https://www.imdb.com/title/tt0111161/");
  });

  it("refuses everything else, including look-alikes and other schemes", () => {
    for (const bad of ["https://www.imdb.com/name/nm0000151/", "https://www.imdb.com.evil.example/title/", "http://www.imdb.com/title/tt1/",
      "http://sonarr.lan:9999/", "https://sonarr.lan:8989/", "http://u:p@sonarr.lan:8989/", "javascript:alert(1)", "data:text/html,x", "not a url"]) {
      expect(allowedLink(parsed, entries, bad), bad).toBeUndefined();
    }
  });
});

describe("storage in the manifest", () => {
  it("recommends 1 KB to 1 MB per person, with a purpose", () => {
    expect(widgetManifestSchema.safeParse(manifest({ storage: { perUser: 65536, purpose: "Your notes" } })).success).toBe(true);
    for (const storage of [{ perUser: 100, purpose: "x" }, { perUser: 2 * 1024 * 1024, purpose: "x" }, { perUser: 2048 }, { perUser: 2048, purpose: "x", total: 1 }]) {
      expect(widgetManifestSchema.safeParse(manifest({ storage })).success, JSON.stringify(storage)).toBe(false);
    }
  });
});
