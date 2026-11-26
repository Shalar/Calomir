/**
 * Purpose: Reads client details from a request for sessions and the audit log.
 * Responsibilities: Return the client IP (trusted-proxy aware via Express) and user agent.
 * Public APIs: clientInfoOf
 * Dependencies: express types
 * Notes: request.ip honors X-Forwarded-For only from proxies listed in trustedProxies.
 */
import type { Request } from "express";
import type { SessionClientInfo } from "../auth/session-service.js";

export function clientInfoOf(request: Request): SessionClientInfo {
  const userAgent = request.headers["user-agent"];
  return { ipAddress: request.ip, userAgent: typeof userAgent === "string" ? userAgent : undefined };
}
