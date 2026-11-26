/**
 * Purpose: Reads and writes the session cookie.
 * Responsibilities: One place for the cookie's name and flags (HttpOnly, SameSite=Lax, Secure on HTTPS).
 * Public APIs: SESSION_COOKIE_NAME, readSessionCookie, writeSessionCookie, clearSessionCookie
 * Dependencies: express types, ./session-service
 * Notes: Secure follows req.secure, which honors X-Forwarded-Proto only from trusted proxies.
 */
import type { Request, Response } from "express";
import { SESSION_LIFETIME } from "./session-service.js";

export const SESSION_COOKIE_NAME = "calomir_session";

export function readSessionCookie(request: Request): string | undefined {
  const cookies: unknown = request.cookies;
  if (typeof cookies !== "object" || cookies === null) {
    return undefined;
  }
  const value = (cookies as Record<string, unknown>)[SESSION_COOKIE_NAME];
  return typeof value === "string" && value.length > 0 && value.length <= 128 ? value : undefined;
}

export function writeSessionCookie(request: Request, response: Response, token: string): void {
  response.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: request.secure,
    path: "/",
    maxAge: SESSION_LIFETIME.absoluteMs,
  });
}

export function clearSessionCookie(request: Request, response: Response): void {
  response.clearCookie(SESSION_COOKIE_NAME, { httpOnly: true, sameSite: "lax", secure: request.secure, path: "/" });
}
