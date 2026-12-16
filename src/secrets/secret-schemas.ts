/**
 * Purpose: What an admin may send to add or change a secret, by type.
 * Responsibilities: The zod schemas for a credential of each type (key, login, template), and for creating
 *                   and updating a secret, with the checks that keep a value from breaking out of the header it's
 *                   sent in.
 * Public APIs: secretCreateSchema, secretUpdateSchema, SecretCreate, SecretUpdate, credentialInputSchema, CredentialInput,
 *              originOf, baseAddressOf, allowsAddress, hasControl, MAX_ADDRESSES, MAX_LIST_VALUES
 * Dependencies: zod
 * Notes: A secret's type can't change: an update names the type it expects, and the store refuses a mismatch.
 *        A template's address is allowed only its own origin, so it takes no allowedOrigins.
 */
import { z } from "zod";

/** "scheme://host[:port]" for a URL, lowercased, default ports dropped. */
export function originOf(url: string): string {
  return new URL(url).origin;
}

/** Whether `text` holds a line break or another control character (values go into request headers). */
export function hasControl(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

const CONTROL_FREE = "Leave out line breaks and control characters.";

/**
 * A service's base address, as a secret's allowed address: http(s), with a path if the service has one (a URL base
 * like /sonarr, or a Home Assistant calendar's /api/calendars/<entity>), but no query, fragment or credentials.
 * Stored without a trailing slash; a bare origin is a base address too.
 */
export function baseAddressOf(url: string): string {
  const parsed = new URL(url);
  const path = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${path}`;
}

/**
 * Whether `url` is exactly one of `bases` (a trailing slash aside). A widget either builds its requests from that
 * address (adding the paths its manifest declares) or reads it as it is; either way it starts from one of these.
 */
export function allowsAddress(bases: readonly string[], url: string): boolean {
  try {
    const address = baseAddressOf(url);
    return bases.some((base) => base === address);
  } catch {
    return false;
  }
}

/**
 * Whether `url` is under one of `bases` (the same scheme and host, and the base's path or below it): for addresses a
 * service hands out itself, such as a playlist's segments, that a key may follow.
 */
export function allowsUnder(bases: readonly string[], url: string): boolean {
  try {
    const target = new URL(url);
    if (target.username !== "" || target.password !== "") {
      return false;
    }
    return bases.some((base) => {
      const allowed = new URL(base);
      const path = allowed.pathname.replace(/\/+$/, "");
      return target.origin === allowed.origin && (target.pathname === path || target.pathname.startsWith(`${path}/`) || path === "");
    });
  } catch {
    return false;
  }
}

const origin = z.string().trim().max(500)
  .refine((value) => { try { const url = new URL(value); return (url.protocol === "http:" || url.protocol === "https:") && url.username === "" && url.password === "" && url.search === "" && url.hash === ""; } catch { return false; } }, "Enter a service's base address like http://sonarr.lan:8989 or http://host/sonarr (no ? or #).")
  .transform((value) => baseAddressOf(value));
const name = z.string().trim().min(1).max(128);
const description = z.string().trim().max(500);
/** How many addresses one secret may list. */
export const MAX_ADDRESSES = 20;
const origins = z.array(origin).min(1, "Add at least one address this secret may be sent to.").max(MAX_ADDRESSES);
// (Named "origins" for history: since 1.1.0-alpha.6 these are base addresses, path included.)
const value = z.string().min(1, "Enter the value.").max(4096).refine((text) => !hasControl(text), CONTROL_FREE);
const username = z.string().min(1, "Enter the username.").max(200).refine((text) => !hasControl(text) && !text.includes(":"), "Usernames can't contain \":\" or control characters.");
const password = z.string().min(1, "Enter the password.").max(4096).refine((text) => !hasControl(text), CONTROL_FREE);
const address = z.string().trim().max(2000)
  .refine((text) => { try { const url = new URL(text); return url.protocol === "http:" || url.protocol === "https:"; } catch { return false; } }, "Enter an http:// or https:// address.");

const slug = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "Choose what the secret is for.");
const templateValue = z.string().min(1, "Enter the value.").max(500).refine((text) => !hasControl(text), CONTROL_FREE);
/** How many values a template's list field may hold (locations, say). */
export const MAX_LIST_VALUES = 50;
const templateList = z.array(templateValue).min(1, "Add at least one value.").max(MAX_LIST_VALUES)
  .refine((list) => new Set(list).size === list.length, "Each value in the list only once.");

/**
 * A credential as an admin (or a person, for their own source) enters it, by type. A template is a complete address
 * with {1}, {2}… tags, and one value per field (a list field, a list); with no fields, the address is whole as it is.
 */
export const credentialInputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("key"), value }).strict(),
  z.object({ type: z.literal("login"), username, password }).strict(),
  z.object({ type: z.literal("template"), address, values: z.array(z.union([templateValue, templateList])).max(6).default([]) }).strict()
    .refine((input) => input.values.filter((item) => Array.isArray(item)).length <= 1, { message: "At most one field can be a list.", path: ["values"] }),
]);

export type CredentialInput = z.infer<typeof credentialInputSchema>;

/** The passed test a new secret must bring (POST /api/admin/secrets/test): its token, and the address it was tried at. */
const test = z.object({ token: z.string().max(200), address: z.string().trim().max(2000) }).strict();

/**
 * A new secret: what it's for (`service`, the slug its widgets declare; the type is the credential's), its credential,
 * and for a key or login the addresses it may be sent to (one is where it was tested). A template goes only to its
 * own address's origin.
 */
export const secretCreateSchema = z.object({
  name, description: description.default(""), service: slug, credential: credentialInputSchema, allowedOrigins: origins.optional(), test,
}).strict();

/** Everything but the type may change. The credential is optional: left out, the stored value stays. */
export const secretUpdateSchema = z.object({
  type: z.enum(["key", "login", "template"]), name, description, allowedOrigins: origins.optional(), credential: credentialInputSchema.optional(),
}).strict().refine((input) => input.credential === undefined || input.credential.type === input.type, { message: "A secret's type can't change.", path: ["credential"] });

export type SecretCreate = z.infer<typeof secretCreateSchema>;
export type SecretUpdate = z.infer<typeof secretUpdateSchema>;
