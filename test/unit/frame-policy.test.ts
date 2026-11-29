/**
 * Purpose: Unit tests for deciding whether a page allows being framed by the dashboard.
 * Responsibilities: X-Frame-Options DENY/SAMEORIGIN, CSP frame-ancestors ('none', 'self', *, hosts, wildcards,
 *                   ports, schemes), CSP overriding X-Frame-Options, and multiple policies.
 * Dependencies: ../../src/menu/frame-policy
 */
import { describe, expect, it } from "vitest";
import { framingVerdict } from "../../src/menu/frame-policy.js";

const DASHBOARD = "https://dash.home.lan";
const PAGE = "https://sonarr.home.lan/";
const verdict = (csp: string[], xfo: string | null, page = PAGE, dashboard = DASHBOARD): string =>
  framingVerdict({ contentSecurityPolicies: csp, xFrameOptions: xfo }, page, dashboard);

describe("framing verdict", () => {
  it("allows pages with no framing headers", () => {
    expect(verdict([], null)).toBe("allowed");
  });

  it("follows X-Frame-Options", () => {
    expect(verdict([], "DENY")).toBe("blocked");
    expect(verdict([], "SAMEORIGIN")).toBe("blocked");
    expect(verdict([], "sameorigin", "https://dash.home.lan/app/")).toBe("allowed");
    expect(verdict([], "ALLOW-FROM https://dash.home.lan")).toBe("allowed");
  });

  it("follows frame-ancestors and lets it override X-Frame-Options", () => {
    expect(verdict(["default-src 'self'; frame-ancestors 'none'"], null)).toBe("blocked");
    expect(verdict(["frame-ancestors 'self'"], null)).toBe("blocked");
    expect(verdict(["frame-ancestors *"], "DENY")).toBe("allowed");
    expect(verdict(["frame-ancestors https://dash.home.lan"], "DENY")).toBe("allowed");
    expect(verdict(["frame-ancestors https://*.home.lan"], null)).toBe("allowed");
    expect(verdict(["frame-ancestors https://other.lan"], null)).toBe("blocked");
    expect(verdict(["frame-ancestors dash.home.lan"], null)).toBe("allowed");
    expect(verdict(["frame-ancestors https:"], null)).toBe("allowed");
    expect(verdict(["frame-ancestors https://dash.home.lan:8443"], null)).toBe("blocked");
    expect(verdict(["frame-ancestors https://dash.home.lan:8443"], null, PAGE, "https://dash.home.lan:8443")).toBe("allowed");
  });

  it("needs every enforced policy to allow", () => {
    expect(verdict(["frame-ancestors *", "frame-ancestors 'none'"], null)).toBe("blocked");
    expect(verdict(["frame-ancestors *, frame-ancestors https://other.lan"], null)).toBe("blocked");
    expect(verdict(["script-src 'self'"], "DENY")).toBe("blocked");
  });
});
