/**
 * Purpose: Says when a widget service's secret may be exposed on the way to the service, for the editor's warnings.
 * Responsibilities: Tell private hosts (the local network) from others; warn when a secret goes over plain http://
 *                   beyond the local network; note when a secret travels in the address itself (where proxies and
 *                   access logs may record it).
 * Public APIs: isPrivateHost, exposureOf, Exposure, allowsAddress
 * Dependencies: ./widget-admin-types
 * Notes: Pure, unit tested. These inform and never block saving: a private-looking name proves nothing about the path
 *        a request takes, so the address note shows whatever the host.
 */
import type { SecretSpec } from "./widget-admin-types.js";

export interface Exposure {
  /** The secret goes over unencrypted http:// to a host beyond the local network. */
  readonly unencrypted: boolean;
  /** The secret is part of the address (a private address, or a key in the query). */
  readonly inAddress: boolean;
}

function ipv4(host: string): number[] | undefined {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) {
    return undefined;
  }
  return parts.map(Number);
}

/** Whether a host is on the local network: Docker names, localhost, local suffixes, private and loopback ranges. */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost") || /\.(lan|local|home\.arpa|internal)$/.test(host)) {
    return true;
  }
  const v4 = ipv4(host);
  if (v4 !== undefined) {
    const [a = 0, b = 0] = v4;
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (host.includes(":")) {
    // IPv6: loopback, unique local (fc00::/7), link local (fe80::/10).
    return host === "::1" || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host);
  }
  // A single word is a Docker service name or a local host name.
  return !host.includes(".");
}

/** How a service entry's secret may be exposed, for its address and the kind's secret. */
export function exposureOf(spec: SecretSpec | undefined, address: string): Exposure {
  if (spec === undefined || spec.type === "none") {
    return { unencrypted: false, inAddress: false };
  }
  let url: URL | undefined;
  try {
    url = new URL(address);
  } catch {
    url = undefined;
  }
  return {
    unencrypted: url?.protocol === "http:" && !isPrivateHost(url.hostname),
    inAddress: spec.type === "address" || (spec.type === "key" && spec.query !== undefined),
  };
}

/** Whether `url` is one of a secret's base addresses, or below one by whole path segments (as the server checks). */
export function allowsAddress(bases: readonly string[], url: string): boolean {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  const path = target.pathname.replace(/\/+$/, "");
  return bases.some((base) => {
    try {
      const allowed = new URL(base);
      const prefix = allowed.pathname.replace(/\/+$/, "");
      return allowed.origin === target.origin && (prefix === "" || path === prefix || path.startsWith(`${prefix}/`));
    } catch {
      return false;
    }
  });
}
