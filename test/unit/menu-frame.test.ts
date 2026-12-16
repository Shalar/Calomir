/**
 * Purpose: Unit tests for the page menu apps are framed in.
 * Responsibilities: Where an item's frame goes (its address, or a page under it), whether a request comes from
 *                   Calomir's own page, and the page's escaping and policy.
 * Dependencies: vitest, ../../src/menu/menu-frame
 */
import { describe, expect, it } from "vitest";
import { frameAddress, framePage, fromCalomir, MENU_FRAME_CSP } from "../../src/menu/menu-frame.js";
import type { UserMenuItem } from "../../src/menu/menu-types.js";

const item = (overrides: Partial<UserMenuItem> = {}): UserMenuItem => ({
  kind: "item", id: "i1", label: "Sonarr", url: "https://sonarr.example/app/", pingOrigin: null, openMode: "frame", icon: null, frameStatus: null, ...overrides,
});

describe("frameAddress", () => {
  it("is the item's address, or a page under it", () => {
    expect(frameAddress(item(), undefined)).toBe("https://sonarr.example/app/");
    expect(frameAddress(item(), "https://sonarr.example/app/series/7?x=1")).toBe("https://sonarr.example/app/series/7?x=1");
    expect(frameAddress(item(), "https://sonarr.example/app")).toBe("https://sonarr.example/app");
  });

  it("is nothing elsewhere, or for an app that doesn't open in a frame", () => {
    expect(frameAddress(item(), "https://sonarr.example/apple")).toBeUndefined();
    expect(frameAddress(item(), "https://sonarr.example.attacker.example/app/")).toBeUndefined();
    expect(frameAddress(item(), "https://attacker.example/?leak=1")).toBeUndefined();
    expect(frameAddress(item(), "javascript:alert(1)")).toBeUndefined();
    expect(frameAddress(item(), "not a url")).toBeUndefined();
    expect(frameAddress(item({ openMode: "tab" }), undefined)).toBeUndefined();
    expect(frameAddress(item({ frameStatus: "blocked" }), undefined)).toBeUndefined();
  });
});

describe("fromCalomir", () => {
  it("trusts Sec-Fetch-Site when the browser sends it", () => {
    expect(fromCalomir({ "sec-fetch-site": "same-origin" }, "calomir.test")).toBe(true);
    expect(fromCalomir({ "sec-fetch-site": "cross-site", referer: "http://calomir.test/" }, "calomir.test")).toBe(false);
    expect(fromCalomir({ "sec-fetch-site": "same-site" }, "calomir.test")).toBe(false);
    expect(fromCalomir({ "sec-fetch-site": "none" }, "calomir.test")).toBe(false);
  });

  it("on plain http, wants a Referer from Calomir itself", () => {
    expect(fromCalomir({ referer: "http://calomir.test/app/i1" }, "calomir.test")).toBe(true);
    expect(fromCalomir({}, "calomir.test")).toBe(false);
    expect(fromCalomir({ referer: "http://attacker.example/" }, "calomir.test")).toBe(false);
    expect(fromCalomir({ referer: "nonsense" }, "calomir.test")).toBe(false);
    expect(fromCalomir({ referer: "http://calomir.test/" }, undefined)).toBe(false);
  });
});

describe("framePage", () => {
  it("frames the address, escaped, sandboxed, under a policy with no scripts", () => {
    const page = framePage('https://a.example/?q="><script>', "Tom & <Jerry>");
    expect(page).toContain('src="https://a.example/?q=&quot;&gt;&lt;script&gt;"');
    expect(page).toContain("<title>Tom &amp; &lt;Jerry&gt;</title>");
    expect(page).toContain('sandbox="allow-same-origin allow-scripts');
    expect(page).not.toContain("<script");
    expect(MENU_FRAME_CSP).toContain("default-src 'none'");
    expect(MENU_FRAME_CSP).not.toContain("script-src");
  });
});
