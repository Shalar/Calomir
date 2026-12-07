/**
 * Purpose: How a credential is stored: what the vault encrypts for each type, and how it's read back for a request.
 * Responsibilities: encodeCredential turns an entered credential into the text the vault encrypts, a template's list
 *                   (stored apart, in plain, so the widget editor can offer it) and the origin a template is
 *                   bound to; decodeCredential turns stored text back into a Credential, a template's list
 *                   value filled in from the entry's choice.
 * Public APIs: encodeCredential, decodeCredential, EncodedCredential, credentialSubject, assertNoList
 * Dependencies: ../errors/app-errors, ./secret-schemas, ../widgets/host/service-credentials, ../widgets/host/service-target
 * Notes: Shared by the secret store and people's own sources. A login is JSON { username, password }; a template is
 *        JSON { address, values, list? } where values has "" in the list field's place.
 */
import { ForbiddenError, InvalidInputError } from "../errors/app-errors.js";
import type { Credential } from "../widgets/host/service-credentials.js";
import { checkTemplateAddress, fixedOriginOf } from "../widgets/host/service-target.js";
import { originOf, type CredentialInput } from "./secret-schemas.js";

export interface EncodedCredential {
  /** What the vault encrypts. */
  readonly plain: string;
  /** A template's list field values, stored in plain; null otherwise. */
  readonly choices: string[] | null;
  /** The only origin a template may go to (its address's); null for a secret listing its addresses. */
  readonly origin: string | null;
}

interface StoredTemplate {
  readonly address: string;
  readonly values: string[];
  readonly list?: number;
}

/** The entered credential as stored. A template's address is checked against its number of fields. */
export function encodeCredential(input: CredentialInput): EncodedCredential {
  switch (input.type) {
    case "key":
      return { plain: input.value, choices: null, origin: null };
    case "login":
      return { plain: JSON.stringify({ username: input.username, password: input.password }), choices: null, origin: null };
    case "template": {
      const list = input.values.findIndex((item) => Array.isArray(item));
      const values = input.values.map((item) => (Array.isArray(item) ? "" : item));
      const address = checkTemplateAddress(input.address, input.values.length);
      const stored: StoredTemplate = { address, values, ...(list < 0 ? {} : { list }) };
      const choices = list < 0 ? null : [...(input.values[list] as string[])];
      return { plain: JSON.stringify(stored), choices, origin: fixedOriginOf(address) ?? originOf(address) };
    }
  }
}

/** The stored credential for a request. A template with a list takes `choice`, which must be one of `choices`. */
export function decodeCredential(type: Credential["type"], plain: string, choices: readonly string[] | null, choice: string | undefined, name: string): Credential {
  switch (type) {
    case "key":
      return { type: "key", value: plain };
    case "login": {
      const parsed = JSON.parse(plain) as { username?: unknown; password?: unknown };
      return { type: "login", username: typeof parsed.username === "string" ? parsed.username : "", password: typeof parsed.password === "string" ? parsed.password : "" };
    }
    case "template": {
      // Saved before templates, an address was stored as itself: a template with no fields.
      const parsed = plain.startsWith("{") ? (JSON.parse(plain) as StoredTemplate) : { address: plain, values: [] };
      const values = [...parsed.values];
      if (parsed.list !== undefined) {
        if (choice === undefined || !(choices ?? []).includes(choice)) {
          throw new ForbiddenError(`Choose one of the values listed in the secret "${name}" for this service.`);
        }
        values[parsed.list] = choice;
      }
      return { type: "template", address: parsed.address, values };
    }
  }
}

/** A credential as one text, for signing a passed test: every value, in a fixed order. */
export function credentialSubject(input: CredentialInput): string {
  switch (input.type) {
    case "key":
      return JSON.stringify(["key", input.value]);
    case "login":
      return JSON.stringify(["login", input.username, input.password]);
    case "template":
      return JSON.stringify(["template", input.address, input.values]);
  }
}

/** Refuses a template list where it isn't allowed (people's own sources take one value per field). */
export function assertNoList(input: CredentialInput): void {
  if (input.type === "template" && input.values.some((item) => Array.isArray(item))) {
    throw new InvalidInputError("Enter one value for each field.", [], [{ path: "credential.values", code: "invalid" }]);
  }
}
