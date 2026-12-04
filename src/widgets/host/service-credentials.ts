/**
 * Purpose: Turns a stored credential into what a request to its service carries, as the manifest's `secret` says.
 * Responsibilities: Define Credential (what a secret holds, by type) and build the request headers: a key in its
 *                   header (inside its format, if any), or a login as HTTP Basic authentication. An address adds no
 *                   header: the address itself is fetched (see feed-request).
 * Public APIs: Credential, credentialHeaders
 * Dependencies: ./widget-manifest
 * Notes: Pure functions. Values were checked for line breaks and control characters when saved, so a value can't add
 *        a header of its own; this refuses a mismatched type rather than send a credential the wrong way.
 */
import { ForbiddenError } from "../../errors/app-errors.js";
import type { SecretSpec } from "./widget-manifest.js";

export type Credential =
  | { readonly type: "key"; readonly value: string }
  | { readonly type: "login"; readonly username: string; readonly password: string }
  | { readonly type: "address"; readonly address: string };

/** The headers that sign a request in, for a service whose manifest declares `spec`. */
export function credentialHeaders(spec: SecretSpec, credential: Credential, service: string): Record<string, string> {
  if (spec.type !== credential.type) {
    throw new ForbiddenError(`${service} needs a different kind of secret than the one chosen.`);
  }
  switch (credential.type) {
    case "key":
      return spec.type === "key" ? { [spec.header]: spec.format === undefined ? credential.value : spec.format.replace("{secret}", credential.value) } : {};
    case "login":
      return { Authorization: `Basic ${Buffer.from(`${credential.username}:${credential.password}`, "utf8").toString("base64")}` };
    case "address":
      return {};
  }
}
