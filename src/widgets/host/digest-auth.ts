/**
 * Purpose: HTTP Digest authentication (RFC 7616) for services that take it (rTorrent behind a web server, routers):
 *          the password never travels, only a hash of it with the server's one-time value.
 * Responsibilities: Read a Digest challenge from WWW-Authenticate (realm, nonce, qop, opaque, algorithm), and build
 *                   the Authorization answer for one request (method and request target), MD5 or SHA-256, with or
 *                   without "-sess", qop "auth" or none (RFC 2069).
 * Public APIs: DigestChallenge, parseDigestChallenge, digestAuthorization
 * Dependencies: node:crypto
 * Notes: Pure functions; the caller counts requests per challenge (nc) and makes the client nonce. "auth-int" (hashing
 *        the body) isn't offered, so a challenge that allows only it is refused. Quoted values are escaped.
 */
import { createHash, randomBytes } from "node:crypto";

export interface DigestChallenge {
  readonly realm: string;
  readonly nonce: string;
  readonly opaque?: string;
  /** "auth" when the server asks for it; undefined for the old form without qop. */
  readonly qop?: "auth";
  readonly algorithm: "MD5" | "MD5-sess" | "SHA-256" | "SHA-256-sess";
}

const ALGORITHMS = ["MD5", "MD5-sess", "SHA-256", "SHA-256-sess"] as const;

/** The Digest challenge in a WWW-Authenticate value, or undefined if there's none Calomir can answer. */
export function parseDigestChallenge(header: string | null): DigestChallenge | undefined {
  const at = header?.search(/(^|,\s*)Digest\s/i) ?? -1;
  if (header === null || at < 0) {
    return undefined;
  }
  const params = new Map<string, string>();
  const text = header.slice(at).replace(/^,?\s*Digest\s+/i, "");
  for (const match of text.matchAll(/([A-Za-z-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g)) {
    const name = (match[1] ?? "").toLowerCase();
    if (!params.has(name)) {
      params.set(name, match[2] === undefined ? (match[3] ?? "") : match[2].replace(/\\(.)/g, "$1"));
    }
  }
  const realm = params.get("realm");
  const nonce = params.get("nonce");
  const algorithm = (params.get("algorithm") ?? "MD5").toUpperCase().replace("-SESS", "-sess");
  const qops = params.get("qop")?.split(",").map((one) => one.trim().toLowerCase());
  if (realm === undefined || nonce === undefined || nonce === "" || !(ALGORITHMS as readonly string[]).includes(algorithm) || (qops !== undefined && !qops.includes("auth"))) {
    return undefined;
  }
  const opaque = params.get("opaque");
  return { realm, nonce, algorithm: algorithm as DigestChallenge["algorithm"], ...(opaque === undefined ? {} : { opaque }), ...(qops === undefined ? {} : { qop: "auth" as const }) };
}

function quoted(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
}

/**
 * The Authorization value for one request: `method` and `uri` (the path and query sent), the `nc`th use of this
 * challenge, and a client nonce (a fresh random one unless given, for tests).
 */
export function digestAuthorization(challenge: DigestChallenge, method: string, uri: string, username: string, password: string, nc: number, cnonce = randomBytes(16).toString("hex")): string {
  const hash = (text: string): string => createHash(challenge.algorithm.startsWith("SHA-256") ? "sha256" : "md5").update(text, "utf8").digest("hex");
  const count = nc.toString(16).padStart(8, "0");
  let ha1 = hash(`${username}:${challenge.realm}:${password}`);
  if (challenge.algorithm.endsWith("-sess")) {
    ha1 = hash(`${ha1}:${challenge.nonce}:${cnonce}`);
  }
  const ha2 = hash(`${method}:${uri}`);
  const response = challenge.qop === "auth" ? hash(`${ha1}:${challenge.nonce}:${count}:${cnonce}:auth:${ha2}`) : hash(`${ha1}:${challenge.nonce}:${ha2}`);
  const parts = [
    `username=${quoted(username)}`, `realm=${quoted(challenge.realm)}`, `nonce=${quoted(challenge.nonce)}`, `uri=${quoted(uri)}`,
    `algorithm=${challenge.algorithm}`, `response=${quoted(response)}`,
    ...(challenge.qop === "auth" ? ["qop=auth", `nc=${count}`, `cnonce=${quoted(cnonce)}`] : []),
    ...(challenge.opaque === undefined ? [] : [`opaque=${quoted(challenge.opaque)}`]),
  ];
  return `Digest ${parts.join(", ")}`;
}
