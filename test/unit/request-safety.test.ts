/**
 * Purpose: Unit tests for the baseline security headers.
 * Responsibilities: The app's Content-Security-Policy is sent on every response and only allows Calomir's own
 *                   scripts and connections; HSTS is sent over HTTPS only, without includeSubDomains.
 * Dependencies: vitest, express types, ../../src/http/request-safety
 */
import type { NextFunction, Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { APP_CSP, HSTS, securityHeaders } from "../../src/http/request-safety.js";

function headersFor(secure: boolean): Record<string, string> {
  const headers: Record<string, string> = {};
  const response = { setHeader: (name: string, value: string) => { headers[name] = value; } } as unknown as Response;
  let called = false;
  const next: NextFunction = () => { called = true; };
  securityHeaders({ secure } as unknown as Request, response, next);
  expect(called).toBe(true);
  return headers;
}

describe("security headers", () => {
  it("sends a strict Content-Security-Policy on every response", () => {
    const headers = headersFor(false);
    expect(headers["Content-Security-Policy"]).toBe(APP_CSP);
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    const directives = new Map(APP_CSP.split("; ").map((directive) => {
      const [name = "", ...values] = directive.split(" ");
      return [name, values] as const;
    }));
    expect(directives.get("script-src")).toEqual(["'self'"]);
    expect(directives.get("connect-src")).toEqual(["'self'"]);
    expect(directives.get("object-src")).toEqual(["'none'"]);
    expect(directives.get("frame-ancestors")).toEqual(["'self'"]);
    // A frame's navigations are checked against this: a widget can't navigate its frame off Calomir.
    expect(directives.get("frame-src")).toEqual(["'self'"]);
    expect(APP_CSP).not.toContain("unsafe-eval");
  });

  it("sends HSTS over HTTPS only, without includeSubDomains", () => {
    expect(headersFor(false)["Strict-Transport-Security"]).toBeUndefined();
    expect(headersFor(true)["Strict-Transport-Security"]).toBe(HSTS);
    expect(HSTS).not.toContain("includeSubDomains");
  });
});
