/**
 * Purpose: The part of the widget manifest that says which services a widget talks to and what each needs to sign in.
 * Responsibilities: The zod schema for one service kind: its label, the service it is (`service`, a lowercase slug
 *                   any widget may share), its secret (`key`, `login` or `template`, with how Calomir sends it), the address it takes (`url`: "base" or "full") and its testPath. Helpers for the slug, the
 *                   address type and template tags.
 * Public APIs: serviceKindSchema, ServiceKind, secretSpecSchema, SecretSpec, SecretType, StoredSecretType, SECRET_TYPES,
 *              TemplateSpec, TEMPLATE_TAG, templateTags, serviceSlugOf, urlTypeOf, UrlType, SERVICE_SLUG, MAX_TEMPLATE_FIELDS
 * Dependencies: zod
 * Notes: A secret is identified by its pair, the service slug and the secret type ("sonarr" + "key"): any widget that
 *        declares the same pair can use it. Every secret is bound to an address: there's no secret-less service.
 *        Older manifests' secretPlacement/secretHeader/secretScheme, and "address" secrets, are read as the matching
 *        `secret` (an address is a template with no fields).
 */
import { z } from "zod";

const label = z.string().trim().min(1).max(80);
const secretHelp = z.string().trim().min(1).max(200);
/** A header name Calomir may put a credential in. */
const headerName = z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/);
/** A query parameter a credential may travel in (SABnzbd's "apikey"): it's then part of the address. */
const queryName = z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/);
const servicePath = z.string().max(500).regex(/^\/[A-Za-z0-9/_.:-]*$/, "Give a fixed path such as /api/v2/auth/login.");
/** Printable text around "{secret}", e.g. 'MediaBrowser Token="{secret}"'. */
const secretFormat = z.string().max(200).regex(/^[\x20-\x7E]*$/, "Use printable characters only.")
  .refine((value) => value.split("{secret}").length === 2, "Put {secret} in the format exactly once.");

/** A service's slug: lowercase letters, digits and "-", like "sonarr" or "home-assistant". */
export const SERVICE_SLUG = /^[a-z][a-z0-9-]{0,39}$/;
/** A template's numbered tags, {1} to {6}: each is filled with that field's value. */
export const TEMPLATE_TAG = /\{([1-9])\}/g;
export const MAX_TEMPLATE_FIELDS = 6;

/** The field numbers `text` uses, e.g. [1, 2] for "/bot{1}/x?q={2}". */
export function templateTags(text: string): number[] {
  return [...text.matchAll(TEMPLATE_TAG)].map((match) => Number(match[1]));
}

/** A value in a sign-in request: fixed text in which "{username}" and "{password}" are filled in. */
const signInValue = z.string().max(500).regex(/^[\x20-\x7E]*$/, "Use printable characters only.");
/** A JSON sign-in body, whose strings may hold "{username}" and "{password}" (filled in JSON-escaped). */
const signInJson: z.ZodType = z.lazy(() => z.union([z.string().max(500), z.number(), z.boolean(), z.null(), z.array(signInJson).max(20), z.record(z.string().max(64), signInJson)]));

/**
 * How a login signs in when the service doesn't take HTTP Basic on every request:
 * - `signIn`: a request made first (form or JSON body), whose answer gives what to `keep`;
 * - `keep`: cookies by name, a response header, or a JSON field, sent back on each request (`sendAs`, a header);
 * - `handshakeStatus`: a status (Transmission's 409) whose answer carries a new value for `keep`; the request is
 *   then repeated once with it;
 * - `basic`: also send HTTP Basic on each request (Transmission); without `signIn`, it's the default.
 */
const sessionSchema = z.object({
  signIn: z.object({
    method: z.literal("POST"),
    path: servicePath,
    form: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/), signInValue).optional(),
    json: signInJson.optional(),
  }).strict().refine((request) => (request.form === undefined) !== (request.json === undefined), "A sign-in sends a form or a JSON body.").optional(),
  keep: z.discriminatedUnion("from", [
    z.object({ from: z.literal("cookie"), names: z.array(z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/)).min(1).max(5) }).strict(),
    z.object({ from: z.literal("header"), name: headerName, sendAs: headerName.optional() }).strict(),
    z.object({ from: z.literal("json"), path: z.string().regex(/^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)*$/), sendAs: headerName }).strict(),
  ]),
  handshakeStatus: z.number().int().min(400).max(499).optional(),
  basic: z.boolean().optional(),
}).strict().refine((session) => session.signIn !== undefined || (session.handshakeStatus !== undefined && session.keep.from === "header"),
  "A session either signs in first, or takes a header from a handshake status.");

/** One value a template takes. A `list` field holds several (locations, say): each widget entry picks one. */
const templateFieldSchema = z.object({ label, help: secretHelp.optional(), list: z.boolean().optional() }).strict();

/**
 * What a service needs to sign in, and how Calomir sends it. Admins enter it in a form shaped by this:
 * - "key": one value (an API key or token) sent in `header` or `query`, optionally inside `format`;
 * - "login": a username and password, sent as HTTP Basic authentication or through a sign-in `session`;
 * - "template": the address itself is the secret: a complete address the admin gives, whose {1}, {2}… tags are
 *   filled from the named `fields` (none for an address that's whole as it is, such as a private calendar feed).
 */
export const secretSpecSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("key"), label: label.optional(), help: secretHelp.optional(), header: headerName.optional(), query: queryName.optional(), format: secretFormat.optional() }).strict()
    .refine((spec) => (spec.header === undefined) !== (spec.query === undefined), "A key goes in a header or a query parameter: name exactly one."),
  z.object({ type: z.literal("login"), label: label.optional(), help: secretHelp.optional(), session: sessionSchema.optional() }).strict(),
  z.object({ type: z.literal("template"), label: label.optional(), help: secretHelp.optional(), fields: z.array(templateFieldSchema).max(MAX_TEMPLATE_FIELDS).default([]) }).strict()
    .refine((spec) => spec.fields.filter((field) => field.list === true).length <= 1, "At most one template field can be a list."),
]);

export type SecretSpec = z.infer<typeof secretSpecSchema>;
export type SecretType = SecretSpec["type"];
export type TemplateSpec = Extract<SecretSpec, { type: "template" }>;
/** The types a stored secret can have (the same as a service's, now that every service takes one). */
export type StoredSecretType = SecretType;
export const SECRET_TYPES: readonly StoredSecretType[] = ["key", "login", "template"];

/** Manifests from before templates said `"type": "address"`: that's a template with no fields. */
function upgradeAddressSecret(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("secret" in value)) {
    return value;
  }
  const secret = value.secret;
  if (typeof secret !== "object" || secret === null || !("type" in secret) || secret.type !== "address") {
    return value;
  }
  return { ...value, secret: { ...secret, type: "template", fields: [] } };
}

/**
 * Manifests written before typed secrets said secretPlacement/secretHeader/secretScheme; they're read as the matching
 * `secret`. Anything that doesn't map cleanly is left in place for the strict schema to refuse.
 */
export function upgradeLegacySecret(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return value;
  }
  const { secretPlacement, secretHeader, secretScheme, ...rest } = value as Record<string, unknown>;
  if (secretPlacement === undefined && secretHeader === undefined && secretScheme === undefined) {
    return value;
  }
  if ("secret" in rest) {
    return value;
  }
  if (secretPlacement === "url") {
    return secretHeader === undefined && secretScheme === undefined ? { ...rest, secret: { type: "template", fields: [] } } : value;
  }
  if ((secretPlacement !== undefined && secretPlacement !== "header") || (secretScheme !== undefined && secretScheme !== "Bearer")) {
    return value;
  }
  return { ...rest, secret: { type: "key", header: secretHeader, ...(secretScheme === "Bearer" ? { format: "Bearer {secret}" } : {}) } };
}

export const serviceKindSchema = z.preprocess((value) => upgradeAddressSecret(upgradeLegacySecret(value)), z.object({
  label,
  /** Which service this is, shared between widgets: a secret for "sonarr" + "key" works in every widget declaring that pair. Defaults to the kind's name, lowercased. */
  service: z.string().regex(SERVICE_SLUG, "Use lowercase letters, digits and -, starting with a letter.").optional(),
  secret: secretSpecSchema,
  /**
   * The address the widget takes: "base" (a service's base address it adds its actions' paths to) or "full" (an
   * address it reads as it is; its actions' paths are empty). Required, except for a template, whose address is
   * read as it is unless it says "base".
   */
  url: z.enum(["base", "full"]).optional(),
  /** A GET path that shows whether the secret works (only the outcome is shown). */
  testPath: z.string().regex(/^\/[A-Za-z0-9/_.-]*$/).optional(),
}).strict());

export type ServiceKind = z.infer<typeof serviceKindSchema>;

/** What a service's address is: built on ("base") or read as it is ("full"). */
export type UrlType = "base" | "full";

export function urlTypeOf(kind: ServiceKind): UrlType {
  return kind.url ?? (kind.secret.type === "template" ? "full" : "base");
}

/** The service a kind is, for matching secrets: its `service`, or its name lowercased. */
export function serviceSlugOf(name: string, kind: ServiceKind): string {
  return kind.service ?? name.toLowerCase();
}
