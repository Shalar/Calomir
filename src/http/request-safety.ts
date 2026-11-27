/**
 * Purpose: Express middleware applied to every request before it reaches a NestJS app.
 * Responsibilities: Baseline security headers, and cross-site request protection for state-changing
 *                   API calls: JSON content type required, and Origin (when sent) must match the host.
 * Public APIs: securityHeaders, crossSiteProtection
 * Dependencies: express types
 * Notes: OIDC back-channel logout is exempt: the IdP posts a signed logout token as a form, without cookies.
 *        SameSite=Lax cookies plus a required JSON content type means a cross-site form can't make
 *        an authenticated write: browsers can't send application/json cross-origin without CORS approval.
 */
import type { NextFunction, Request, Response } from "express";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** Server-to-server endpoints called by an IdP with a form body and no cookies. */
const SERVER_TO_SERVER = /^\/api\/auth\/oidc\/[a-z0-9-]+\/backchannel-logout$/;

export function securityHeaders(_request: Request, response: Response, next: NextFunction): void {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "same-origin");
  response.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
  next();
}

export function crossSiteProtection(request: Request, response: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(request.method) || !request.path.startsWith("/api/") || SERVER_TO_SERVER.test(request.path)) {
    next();
    return;
  }
  const contentType = request.headers["content-type"] ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    reject(response, "API writes must use Content-Type: application/json.");
    return;
  }
  const origin = request.headers.origin;
  if (origin !== undefined && !sameHost(origin, request)) {
    reject(response, "Cross-site requests are not allowed.");
    return;
  }
  next();
}

function sameHost(origin: string, request: Request): boolean {
  try {
    return new URL(origin).host === request.host;
  } catch {
    return false;
  }
}

function reject(response: Response, message: string): void {
  response.status(403).json({ error: { code: "cross_site_blocked", message } });
}
