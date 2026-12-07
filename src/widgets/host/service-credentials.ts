/**
 * Purpose: Turns a stored credential into what a request to its service carries, as the manifest's `secret` says.
 * Responsibilities: Define Credential (what a secret holds, by type) and say where it goes: a key in its header or
 *                   query parameter (inside its format, if any), or a login as HTTP Basic authentication (unless its
 *                   session signs in another way). A template adds nothing here: it's the address itself
 *                   (service-target). Sign-in sessions add their own values (service-sessions).
 * Public APIs: Credential, CredentialPlacement, credentialPlacement, basicAuthorization
 * Dependencies: ../../errors/app-errors, ./widget-manifest
 * Notes: Pure functions. Values were checked for line breaks and control characters when saved, so a value can't add
 *        a header of its own; this refuses a mismatched type rather than send a credential the wrong way. A key in the
 *        query is added after the cache key is made, so it's never part of what's cached or compared.
 */
import { ForbiddenError } from "../../errors/app-errors.js";
import type { SecretSpec } from "./service-kinds.js";

export type Credential =
  | { readonly type: "key"; readonly value: string }
  | { readonly type: "login"; readonly username: string; readonly password: string }
  /** A templated address and one value per field (a list field's value already chosen). */
  | { readonly type: "template"; readonly address: string; readonly values: readonly string[] };

/** What a request carries for its credential. */
export interface CredentialPlacement {
  readonly headers: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string>>;
}

export function basicAuthorization(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

/** Where a credential goes in a request to a service whose manifest declares `spec`. */
export function credentialPlacement(spec: SecretSpec, credential: Credential, service: string): CredentialPlacement {
  if (spec.type !== credential.type) {
    throw new ForbiddenError(`${service} needs a different kind of secret than the one chosen.`);
  }
  switch (credential.type) {
    case "key": {
      if (spec.type !== "key") {
        return { headers: {}, query: {} };
      }
      const value = spec.format === undefined ? credential.value : spec.format.replace("{secret}", credential.value);
      if (spec.query !== undefined) {
        return { headers: {}, query: { [spec.query]: value } };
      }
      return { headers: spec.header === undefined ? {} : { [spec.header]: value }, query: {} };
    }
    case "login": {
      const session = spec.type === "login" ? spec.session : undefined;
      // Basic on every request, unless a sign-in replaces it (and the manifest doesn't ask for both), or Digest does:
      // sessions answer Digest's challenge, and the password never travels.
      const digest = spec.type === "login" && spec.digest === true;
      const basic = !digest && (session === undefined || (session.basic ?? session.signIn === undefined));
      return { headers: basic ? { Authorization: basicAuthorization(credential.username, credential.password) } : {}, query: {} };
    }
    case "template":
      // Where these go depends on the address and path too: service-target.ts places them.
      return { headers: {}, query: {} };
  }
}
