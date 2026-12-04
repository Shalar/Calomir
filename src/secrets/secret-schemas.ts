/**
 * Purpose: What an admin may send to add or change a secret, by type.
 * Responsibilities: The zod schemas for creating and updating a key, a login or a private address, with the checks
 *                   that keep a value from breaking out of the header it's sent in.
 * Public APIs: secretCreateSchema, secretUpdateSchema, SecretCreate, SecretUpdate, originOf, hasControl
 * Dependencies: zod
 * Notes: A secret's type can't change: an update names the type it expects, and the store refuses a mismatch.
 *        A private address's allowed origin is its own, so it takes no allowedOrigins.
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

const origin = z.string().trim().max(500)
  .refine((value) => { try { const url = new URL(value); return (url.protocol === "http:" || url.protocol === "https:") && url.username === "" && url.password === "" && (url.pathname === "/" || url.pathname === "") && url.search === "" && url.hash === ""; } catch { return false; } }, "Enter an origin like http://sonarr.lan:8989 (scheme, host and port; no path).")
  .transform((value) => originOf(value));
const name = z.string().trim().min(1).max(128);
const description = z.string().trim().max(500);
const origins = z.array(origin).min(1, "Add at least one address this secret may be sent to.").max(20);
const value = z.string().min(1, "Enter the value.").max(4096).refine((text) => !hasControl(text), CONTROL_FREE);
const username = z.string().min(1, "Enter the username.").max(200).refine((text) => !hasControl(text) && !text.includes(":"), "Usernames can't contain \":\" or control characters.");
const password = z.string().min(1, "Enter the password.").max(4096).refine((text) => !hasControl(text), CONTROL_FREE);
const address = z.string().trim().max(2000)
  .refine((text) => { try { const url = new URL(text); return url.protocol === "http:" || url.protocol === "https:"; } catch { return false; } }, "Enter an http:// or https:// address.");

/** Requests without a type add a key, as before types existed. */
const withKeyDefault = (input: unknown): unknown => (typeof input === "object" && input !== null && !Array.isArray(input) && !("type" in input) ? { ...input, type: "key" } : input);

export const secretCreateSchema = z.preprocess(withKeyDefault, z.discriminatedUnion("type", [
  z.object({ type: z.literal("key"), name, description: description.default(""), value, allowedOrigins: origins }).strict(),
  z.object({ type: z.literal("login"), name, description: description.default(""), username, password, allowedOrigins: origins }).strict(),
  z.object({ type: z.literal("address"), name, description: description.default(""), address }).strict(),
]));

/** The value fields are optional: left out, the stored value stays. A login's username and password change together. */
export const secretUpdateSchema = z.preprocess(withKeyDefault, z.discriminatedUnion("type", [
  z.object({ type: z.literal("key"), name, description, allowedOrigins: origins, value: value.optional() }).strict(),
  z.object({ type: z.literal("login"), name, description, allowedOrigins: origins, username: username.optional(), password: password.optional() }).strict()
    .refine((input) => (input.username === undefined) === (input.password === undefined), { message: "Enter both the username and the password, or neither.", path: ["password"] }),
  z.object({ type: z.literal("address"), name, description, address: address.optional() }).strict(),
]));

export type SecretCreate = z.infer<typeof secretCreateSchema>;
export type SecretUpdate = z.infer<typeof secretUpdateSchema>;
