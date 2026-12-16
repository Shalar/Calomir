/**
 * Purpose: Express middleware applied to every request before it reaches a NestJS app.
 * Responsibilities: Baseline security headers (a Content-Security-Policy for the app, HSTS on HTTPS, nosniff,
 *                   referrer policy), and cross-site request protection for state-changing API calls: JSON
 *                   content type required, and Origin (when sent) must match the host.
 * Public APIs: securityHeaders, crossSiteProtection, APP_CSP, HSTS
 * Dependencies: express types
 * Notes: OIDC back-channel logout is exempt: the IdP posts a signed logout token as a form, without cookies.
 *        SameSite=Lax cookies plus a required JSON content type means a cross-site form can't make
 *        an authenticated write: browsers can't send application/json cross-origin without CORS approval.
 *        The CSP allows only Calomir's own scripts and connections: icons are served through /api/icons and Font
 *        Awesome is bundled, so the browser never needs another site. Inline styles are allowed (the themed <style>
 *        from the page renderer, React style attributes). Frames may only be Calomir's own pages: a frame's
 *        navigations are checked against this, so a widget can't navigate its frame to another site. Menu apps (any
 *        site the admin chose) are framed inside a page of their own, /api/menu/frame/:id (src/menu/menu-frame.ts). Routes that set their own CSP (icons, widget UI files) replace this one.
 *        HSTS leaves out includeSubDomains: homelab domains often have plain-http neighbours.
 */
import type { NextFunction, Request, Response } from "express";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** Server-to-server endpoints called by an IdP with a form body and no cookies. */
const SERVER_TO_SERVER = /^\/api\/auth\/oidc\/[a-z0-9-]+\/backchannel-logout$/;

export const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

/** One year; sent only over HTTPS (directly or through a trusted proxy). */
export const HSTS = "max-age=31536000";

export function securityHeaders(request: Request, response: Response, next: NextFunction): void {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "same-origin");
  response.setHeader("Content-Security-Policy", APP_CSP);
  if (request.secure) {
    response.setHeader("Strict-Transport-Security", HSTS);
  }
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
