/**
 * Purpose: Reads and writes the session cookie.
 * Responsibilities: One place for the cookie's name and flags (HttpOnly, SameSite=Lax, Secure on HTTPS). Its
 *                   Max-Age is given by the caller from SessionService.cookieMaxAgeMs (60 minutes for recovery
 *                   sessions, the absolute session limit otherwise), so the browser drops it when the server would.
 * Public APIs: SESSION_COOKIE_NAME, readSessionCookie, writeSessionCookie, clearSessionCookie
 * Dependencies: express types
 * Notes: Secure follows req.secure, which honors X-Forwarded-Proto only from trusted proxies.
 */
import type { Request, Response } from "express";

export const SESSION_COOKIE_NAME = "calomir_session";

export function readSessionCookie(request: Request): string | undefined {
  const cookies: unknown = request.cookies;
  if (typeof cookies !== "object" || cookies === null) {
    return undefined;
  }
  const value = (cookies as Record<string, unknown>)[SESSION_COOKIE_NAME];
  return typeof value === "string" && value.length > 0 && value.length <= 128 ? value : undefined;
}

export function writeSessionCookie(request: Request, response: Response, token: string, maxAgeMs: number): void {
  response.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: request.secure,
    path: "/",
    maxAge: maxAgeMs,
  });
}

export function clearSessionCookie(request: Request, response: Response): void {
  response.clearCookie(SESSION_COOKIE_NAME, { httpOnly: true, sameSite: "lax", secure: request.secure, path: "/" });
}
