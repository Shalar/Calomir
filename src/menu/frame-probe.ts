/**
 * Purpose: Checks whether a menu item's site lets the dashboard show it in a frame.
 * Responsibilities: Fetch the item URL from the server (headers only, short timeout, redirects followed),
 *                   and turn the final response's framing headers into allowed / blocked / unknown.
 * Public APIs: FrameProbe, FRAME_PROBE
 * Dependencies: ./frame-policy
 * Notes: Run only for admins saving or re-checking an item: users can't make the server fetch anything,
 *        and no response content is kept or returned. Unreachable sites (e.g. only reachable from the
 *        browser, or self-signed TLS) give "unknown" and open in a frame as normal.
 */
import type { FrameStatus } from "../db/entities/menu-item.entity.js";
import { framingVerdict } from "./frame-policy.js";

export interface FrameProbe {
  check(url: string, dashboardOrigin: string): Promise<FrameStatus>;
}

export const FRAME_PROBE = Symbol("FrameProbe");

const TIMEOUT_MS = 5_000;

export class HttpFrameProbe implements FrameProbe {
  public async check(url: string, dashboardOrigin: string): Promise<FrameStatus> {
    try {
      const response = await fetch(url, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "text/html" } });
      await response.body?.cancel();
      const policies: string[] = [];
      response.headers.forEach((value, name) => {
        if (name.toLowerCase() === "content-security-policy") {
          policies.push(value);
        }
      });
      return framingVerdict({ contentSecurityPolicies: policies, xFrameOptions: response.headers.get("x-frame-options") }, response.url === "" ? url : response.url, dashboardOrigin);
    } catch {
      return "unknown";
    }
  }
}
