/**
 * Purpose: Unit tests for where a service request goes: templates filled per position (a value can't change the
 *          server, leave its path segment or add a query parameter), keys and logins at the entry's address, and
 *          joining a path to an address that has its own query.
 * Dependencies: vitest, ../../src/widgets/host (service-target, service-http, service-kinds)
 */
import { describe, expect, it } from "vitest";
import { joinUrl } from "../../src/widgets/host/service-http.js";
import { serviceKindSchema, type ServiceKind } from "../../src/widgets/host/service-kinds.js";
import { checkTemplateAddress, fillTemplateAddress, fixedOriginOf, serviceTarget } from "../../src/widgets/host/service-target.js";

const kind = (raw: Record<string, unknown>): ServiceKind => serviceKindSchema.parse(raw);

describe("template addresses", () => {
  it("fill path values inside their segment and query values as one value", () => {
    expect(fillTemplateAddress("https://w.example/data/{1}?appid={2}&units=metric", ["New York/../admin", "k&x=1#"], "W"))
      .toBe("https://w.example/data/New%20York%2F..%2Fadmin?appid=k%26x%3D1%23&units=metric");
    expect(fillTemplateAddress("https://api.telegram.org/bot{1}", ["123:abc"], "T")).toBe("https://api.telegram.org/bot123%3Aabc");
  });

  it("refuse a value that would make a whole segment . or ..", () => {
    expect(() => fillTemplateAddress("https://w.example/{1}/x", [".."], "W")).toThrow("can't go in its address");
    expect(() => fillTemplateAddress("https://w.example/{1}/x", ["."], "W")).toThrow("can't go in its address");
    expect(fillTemplateAddress("https://w.example/{1}/x", ["..."], "W")).toBe("https://w.example/.../x");
  });

  it("are fixed to the origin before their first tag", () => {
    expect(fixedOriginOf("https://w.example/{1}")).toBe("https://w.example");
    expect(fixedOriginOf("https://w.example?q={1}")).toBe("https://w.example");
    expect(fixedOriginOf("https://cal.example/feed.ics?token=1")).toBe("https://cal.example");
    for (const bad of ["https://{1}.example/", "https://w.example{1}/", "https://w.example:{1}/", "https://u:{1}@w.example/", "ftp://w.example/{1}"]) {
      expect(fixedOriginOf(bad), bad).toBeUndefined();
    }
  });

  it("are checked before they're saved: their origin written plainly, every field used, no #", () => {
    expect(checkTemplateAddress(" HTTPS://W.Example:443/{1} ", 1)).toBe("https://w.example/{1}");
    expect(() => checkTemplateAddress("https://w.example/{1}", 2)).toThrow("every field");
    expect(() => checkTemplateAddress("https://w.example/{3}", 2)).toThrow("{1} up to {2}");
    expect(() => checkTemplateAddress("https://w.example/{1}#top", 1)).toThrow("#");
    expect(() => checkTemplateAddress("w.example/{1}", 1)).toThrow("http");
  });
});

describe("serviceTarget", () => {
  it("sends a key or login to the entry's address", () => {
    const sonarr = kind({ label: "Sonarr", url: "base", testPath: "/s", secret: { type: "key", query: "apikey" } });
    expect(serviceTarget(sonarr, "http://sonarr.lan:8989", { type: "key", value: "k" }, "/api/v3/tag", "Sonarr"))
      .toEqual({ baseUrl: "http://sonarr.lan:8989", path: "/api/v3/tag", headers: {}, query: { apikey: "k" } });
  });

  it("uses a template's filled address as it is, or as the base of the action's path", () => {
    const feed = kind({ label: "Feed", secret: { type: "template" } });
    expect(serviceTarget(feed, "https://cal.example", { type: "template", address: "https://cal.example/f.ics?t=1", values: [] }, "", "Feed").baseUrl).toBe("https://cal.example/f.ics?t=1");
    const bot = kind({ label: "Bot", url: "base", testPath: "/getMe", secret: { type: "template", fields: [{ label: "Token" }] } });
    expect(serviceTarget(bot, "https://api.telegram.org", { type: "template", address: "https://api.telegram.org/bot{1}", values: ["1:a"] }, "/getMe", "Bot"))
      .toEqual({ baseUrl: "https://api.telegram.org/bot1%3Aa", path: "/getMe", headers: {}, query: {} });
  });

  it("refuses a template that isn't on the entry's origin", () => {
    const feed = kind({ label: "Feed", secret: { type: "template" } });
    expect(() => serviceTarget(feed, "https://cal.example", { type: "template", address: "https://evil.example/f.ics", values: [] }, "", "Feed")).toThrow();
  });
});

describe("joinUrl", () => {
  it("adds a path and query, keeping an address's own query exactly as written", () => {
    expect(joinUrl("http://h/sonarr/", "/api", new URLSearchParams({ a: "1" }))).toBe("http://h/sonarr/api?a=1");
    expect(joinUrl("https://cal.example/f.ics?t=a%2Bb~", "", new URLSearchParams())).toBe("https://cal.example/f.ics?t=a%2Bb~");
    expect(joinUrl("https://w.example/bot1?x=1", "/getMe", new URLSearchParams({ y: "2" }))).toBe("https://w.example/bot1/getMe?x=1&y=2");
  });
});
