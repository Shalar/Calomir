/**
 * Purpose: Ties an OIDC sign-in attempt to the browser that started it (login-CSRF protection).
 * Responsibilities: Issue a random binding value in a short-lived HttpOnly cookie at start, read it back
 *                   at the callback, and clear it.
 * Public APIs: issueOidcBinding, readOidcBinding, clearOidcBinding
 * Dependencies: node:crypto, express types
 * Notes: The login service folds the binding into the stored state's hash, so a callback URL replayed in
 *        another browser (e.g. an attacker's own sign-in sent to a victim) finds no pending attempt.
 *        SameSite=Lax still sends the cookie on the provider's top-level redirect back to the callback.
 *        One cookie per provider slug keeps parallel sign-ins in two tabs to different providers working.
 */
import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";

const LIFETIME_MS = 10 * 60 * 1000;

function cookieName(slug: string): string {
  return `calomir_oidc_${slug}`;
}

function cookiePath(slug: string): string {
  return `/api/auth/oidc/${slug}`;
}

export function issueOidcBinding(request: Request, response: Response, slug: string): string {
  const value = randomBytes(32).toString("base64url");
  response.cookie(cookieName(slug), value, { httpOnly: true, sameSite: "lax", secure: request.secure, path: cookiePath(slug), maxAge: LIFETIME_MS });
  return value;
}

export function readOidcBinding(request: Request, slug: string): string | undefined {
  const cookies: unknown = request.cookies;
  if (typeof cookies !== "object" || cookies === null) {
    return undefined;
  }
  const value = (cookies as Record<string, unknown>)[cookieName(slug)];
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

const LINK_COOKIE = "calomir_oidc_link";
const LINK_PATH = "/api/auth/oidc-link";
const LINK_LIFETIME_MS = 30 * 60 * 1000;

/** Ties a held first sign-in (waiting for an emailed link) to this browser. */
export function writeLinkBinding(request: Request, response: Response, value: string): void {
  response.cookie(LINK_COOKIE, value, { httpOnly: true, sameSite: "lax", secure: request.secure, path: LINK_PATH, maxAge: LINK_LIFETIME_MS });
}

export function readLinkBinding(request: Request): string | undefined {
  const cookies: unknown = request.cookies;
  if (typeof cookies !== "object" || cookies === null) {
    return undefined;
  }
  const value = (cookies as Record<string, unknown>)[LINK_COOKIE];
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

export function clearLinkBinding(request: Request, response: Response): void {
  response.clearCookie(LINK_COOKIE, { httpOnly: true, sameSite: "lax", secure: request.secure, path: LINK_PATH });
}

export function clearOidcBinding(request: Request, response: Response, slug: string): void {
  response.clearCookie(cookieName(slug), { httpOnly: true, sameSite: "lax", secure: request.secure, path: cookiePath(slug) });
}
