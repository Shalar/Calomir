/**
 * Purpose: Works out from response headers whether a browser would let the dashboard frame a page.
 * Responsibilities: Evaluate CSP frame-ancestors (every enforced policy must allow) and, when no policy
 *                   sets frame-ancestors, X-Frame-Options, for a given dashboard origin.
 * Public APIs: framingVerdict, FramingHeaders
 * Dependencies: none
 * Notes: Mirrors browser rules: frame-ancestors overrides X-Frame-Options; ALLOW-FROM is ignored by current
 *        browsers; report-only policies don't block. Pure, so it is unit tested directly.
 */

export interface FramingHeaders {
  /** Every Content-Security-Policy header value (not report-only). */
  readonly contentSecurityPolicies: readonly string[];
  readonly xFrameOptions: string | null;
}

/** "allowed" or "blocked" for the dashboard at `dashboardOrigin` framing a page served from `pageUrl`. */
export function framingVerdict(headers: FramingHeaders, pageUrl: string, dashboardOrigin: string): "allowed" | "blocked" {
  const dashboard = new URL(dashboardOrigin);
  const page = new URL(pageUrl);
  const ancestorLists = headers.contentSecurityPolicies
    .flatMap((policy) => policy.split(","))
    .map(frameAncestorsOf)
    .filter((sources): sources is string[] => sources !== undefined);
  if (ancestorLists.length > 0) {
    return ancestorLists.every((sources) => sourcesAllow(sources, dashboard, page)) ? "allowed" : "blocked";
  }
  const options = (headers.xFrameOptions ?? "").split(",").map((value) => value.trim().toLowerCase()).filter((value) => value !== "");
  if (options.includes("deny")) {
    return "blocked";
  }
  if (options.includes("sameorigin")) {
    return dashboard.origin === page.origin ? "allowed" : "blocked";
  }
  return "allowed";
}

function frameAncestorsOf(policy: string): string[] | undefined {
  for (const directive of policy.split(";")) {
    const [name, ...sources] = directive.trim().split(/\s+/);
    if (name?.toLowerCase() === "frame-ancestors") {
      return sources.map((source) => source.toLowerCase());
    }
  }
  return undefined;
}

function sourcesAllow(sources: readonly string[], dashboard: URL, page: URL): boolean {
  if (sources.includes("'none'") && sources.length === 1) {
    return false;
  }
  return sources.some((source) => sourceMatches(source, dashboard, page));
}

function sourceMatches(source: string, dashboard: URL, page: URL): boolean {
  if (source === "*") {
    return dashboard.protocol === "http:" || dashboard.protocol === "https:";
  }
  if (source === "'self'") {
    return dashboard.origin === page.origin;
  }
  if (source.startsWith("'")) {
    return false;
  }
  if (/^[a-z][a-z0-9+.-]*:$/.test(source)) {
    // Scheme source; "http:" also matches https per CSP3.
    return source === dashboard.protocol || (source === "http:" && dashboard.protocol === "https:");
  }
  const match = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*\.)?([^:/]+|\*)(?::(\d+|\*))?(\/.*)?$/.exec(source);
  if (match === null) {
    return false;
  }
  const [, scheme, wildcard, host = "", port] = match;
  if (scheme !== undefined && `${scheme}:` !== dashboard.protocol && !(scheme === "http" && dashboard.protocol === "https:")) {
    return false;
  }
  if (scheme === undefined && dashboard.protocol !== page.protocol && !(page.protocol === "http:" && dashboard.protocol === "https:")) {
    return false;
  }
  const hostname = dashboard.hostname.toLowerCase();
  const hostMatches = wildcard === undefined ? hostname === host : hostname.endsWith(`.${host}`);
  if (!hostMatches) {
    return false;
  }
  const defaultPort = dashboard.protocol === "https:" ? "443" : "80";
  const dashboardPort = dashboard.port === "" ? defaultPort : dashboard.port;
  return port === "*" || (port ?? defaultPort) === dashboardPort;
}
