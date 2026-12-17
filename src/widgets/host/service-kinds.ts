/**
 * Purpose: The part of the widget manifest that says which services a widget talks to and what each needs to sign in.
 * Responsibilities: The zod schema for one service kind: its label, the service it is (`service`, a lowercase slug
 *                   any widget may share), its secret (`key`, `login` or `template`, with how Calomir sends it), the address it takes (`url`: "base" or "full") and its testPath (answered with JSON, or an image). Helpers for the slug, the
 *                   address type and template tags.
 * Public APIs: serviceKindSchema, ServiceKind, secretSpecSchema, SecretSpec, SecretType, StoredSecretType, SECRET_TYPES,
 *              TemplateSpec, TEMPLATE_TAG, templateTags, serviceSlugOf, urlTypeOf, UrlType, SERVICE_SLUG, MAX_TEMPLATE_FIELDS,
 *              userSignInIssues, SIGN_IN_FLOWS, SignInFlow
 * Dependencies: zod
 * Notes: A secret is identified by its pair, the service slug and the secret type ("sonarr" + "key"): any widget that
 *        declares the same pair can use it. Every secret is bound to an address: there's no secret-less service.
 */
import { z } from "zod";
import { fieldPath, fixedPath, headerName, paramName } from "./manifest-names.js";
import { oauthSchema } from "./oauth.js";

const label = z.string().trim().min(1).max(80);
const kindKey = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, "Use camelCase letters and digits, starting with a letter.");
const kindField = fieldPath;

/** Sign-ins Calomir can run so a person never types a password into it. */
export const SIGN_IN_FLOWS = ["plex", "jellyfin", "oauth"] as const;
export type SignInFlow = (typeof SIGN_IN_FLOWS)[number];
const secretHelp = z.string().trim().min(1).max(200);
/** A header name Calomir may put a credential in. */
/** A query parameter a credential may travel in (SABnzbd's "apikey"): it's then part of the address. */
const queryName = paramName;
const servicePath = fixedPath.refine((path) => path.startsWith("/") && !path.includes("{"), "Give a fixed path such as /api/v2/auth/login.");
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
 * - `signIn`: a request made first (form or JSON body; "{username}" and "{password}" filled from a login, "{secret}"
 *   from a key), whose answer gives what to `keep`;
 * - `keep`: cookies by name, a response header, or a JSON field, sent back on each request (`sendAs`, a header);
 * - `handshakeStatus`: a status (Transmission's 409) whose answer carries a new value for `keep`; the request is
 *   then repeated once with it;
 * - `alsoKeep`: more values from the sign-in's answer (UniFi OS keeps a cookie and an X-CSRF-Token header);
 * - `basic`: also send HTTP Basic on each request (Transmission); without `signIn`, it's the default.
 */
/** One value a sign-in's answer gives, kept and sent back on each request. */
const keepSchema = z.discriminatedUnion("from", [
  z.object({ from: z.literal("cookie"), names: z.array(z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/, "Cookie names are HTTP tokens.")).min(1).max(10) }).strict(),
  z.object({ from: z.literal("header"), name: headerName, sendAs: headerName.optional(), format: secretFormat.optional() }).strict(),
  /** `format`: how the value is sent, e.g. "Bearer {secret}" for a JWT a sign-in answers with. */
  z.object({ from: z.literal("json"), path: fieldPath, sendAs: headerName, format: secretFormat.optional() }).strict(),
]);

export type KeepSpec = z.infer<typeof keepSchema>;

const sessionSchema = z.object({
  signIn: z.object({
    method: z.literal("POST"),
    path: servicePath,
    form: z.record(paramName, signInValue).optional(),
    json: signInJson.optional(),
  }).strict().refine((request) => (request.form === undefined) !== (request.json === undefined), "A sign-in sends a form or a JSON body.").optional(),
  keep: keepSchema,
  /** Up to two more values the sign-in's answer gives (UniFi OS: a cookie and an X-CSRF-Token header). */
  alsoKeep: z.array(keepSchema).min(1).max(2).optional(),
  handshakeStatus: z.number().int().min(400).max(499).optional(),
  basic: z.boolean().optional(),
}).strict().refine((session) => session.signIn !== undefined || (session.handshakeStatus !== undefined && session.keep.from === "header"),
  "A session either signs in first, or takes a header from a handshake status.")
  .refine((session) => session.alsoKeep === undefined || session.signIn !== undefined, "Values besides `keep` come from a sign-in's answer.");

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
  /**
   * `session`: a key that signs in instead of going on every request (Seerr's Plex sign-in sends the Plex token once,
   * as "{secret}" in the sign-in's body, and keeps the cookie it answers with).
   */
  z.object({ type: z.literal("key"), label: label.optional(), help: secretHelp.optional(), header: headerName.optional(), query: queryName.optional(), format: secretFormat.optional(), session: sessionSchema.optional() }).strict()
    .refine((spec) => (spec.session === undefined ? (spec.header === undefined) !== (spec.query === undefined) : spec.header === undefined && spec.query === undefined),
      "A key goes in a header or a query parameter (name exactly one), or signs in through a session (then neither).")
    .refine((spec) => spec.session === undefined || (spec.session.signIn !== undefined && spec.session.basic !== true), "A key's session signs in first, without Basic."),
  /** `digest`: HTTP Digest instead of Basic (the password never travels); not with a session. */
  z.object({ type: z.literal("login"), label: label.optional(), help: secretHelp.optional(), session: sessionSchema.optional(), digest: z.boolean().optional() }).strict()
    .refine((spec) => spec.digest !== true || spec.session === undefined, "A login signs in with Digest or with a session, not both."),
  z.object({ type: z.literal("template"), label: label.optional(), help: secretHelp.optional(), fields: z.array(templateFieldSchema).max(MAX_TEMPLATE_FIELDS).default([]) }).strict()
    .refine((spec) => spec.fields.filter((field) => field.list === true).length <= 1, "At most one template field can be a list."),
]);

export type SecretSpec = z.infer<typeof secretSpecSchema>;
export type SecretType = SecretSpec["type"];
export type TemplateSpec = Extract<SecretSpec, { type: "template" }>;
/** The types a stored secret can have (the same as a service's, now that every service takes one). */
export type StoredSecretType = SecretType;
export const SECRET_TYPES: readonly StoredSecretType[] = ["key", "login", "template"];

export const serviceKindSchema = z.object({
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
  testPath: fixedPath.refine((path) => path.startsWith("/") && !path.includes("{"), "Give a fixed path such as /api/v3/system/status.").optional(),
  /**
   * What the testPath answers with: "json" (the default) or "image", for a service that only serves images (an image
   * server such as TMDB's): its answer must then be an image, by its bytes.
   */
  testFormat: z.enum(["json", "image"]).optional(),
  /**
   * Each person signs in themselves (their own login or key, through Calomir's Sign in dialog), and their calls go
   * out as them: the admin gives only the address, with no shared secret. For services that act as the person
   * (making requests in Seerr). A login or key only.
   */
  userSignIn: z.boolean().optional(),
  /**
   * How people sign in without typing a password into Calomir (a service people sign in to, taking a key): "plex"
   * (approve Calomir on plex.tv; the key is their Plex token), "jellyfin" (Quick Connect: a code entered in a
   * Jellyfin app they're signed in to; the key is an access token) or "oauth" (allow Calomir at the provider, with
   * an app the admin registered; the key is the access token, refreshed by Calomir). Typing the key stays possible
   * for plex and jellyfin.
   */
  signInFlow: z.enum(SIGN_IN_FLOWS).optional(),
  /** With signInFlow "oauth": the provider's endpoints and the scopes asked for (see oauth.ts). */
  oauth: oauthSchema.optional(),
  /**
   * After someone signs in: the read action that says who they are and the field with their account id (or, with a
   * sign-in flow, the account the flow signed in), and the kinds of the widget's other services that id is theirs on
   * too (their Plex account in Tautulli), linked for people views.
   */
  whoAmI: z.object({ action: kindKey.optional(), id: kindField.optional(), linkKinds: z.array(kindKey).max(10).default([]) }).strict()
    .refine((spec) => (spec.action === undefined) === (spec.id === undefined), "Name both the action and its id field, or neither.").optional(),
}).strict()
  .refine((kind) => kind.userSignIn !== true || kind.secret.type !== "template", "A service people sign in to themselves takes a login or a key, not a template.")
  .refine((kind) => kind.signInFlow === undefined || (kind.userSignIn === true && kind.secret.type === "key"), "A sign-in flow is for a service people sign in to themselves, taking a key.")
  .refine((kind) => kind.whoAmI === undefined || kind.userSignIn === true, "\"whoAmI\" is for a service people sign in to themselves.")
  .refine((kind) => (kind.oauth !== undefined) === (kind.signInFlow === "oauth"), "Declare `oauth` exactly when the sign-in flow is \"oauth\".")
  .refine((kind) => kind.whoAmI === undefined || kind.whoAmI.action !== undefined || kind.signInFlow !== undefined, "\"whoAmI\" needs an action, unless a sign-in flow says who signed in.");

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

/**
 * The manifest's problems with services people sign in to themselves: those answer with each person's own data, so
 * there's nothing for the admin to filter or hide, and they aren't also sources people add.
 */
export function userSignInIssues(
  services: Readonly<Record<string, { readonly userSignIn?: boolean | undefined; readonly whoAmI?: { readonly action?: string | undefined; readonly id?: string | undefined; readonly linkKinds: readonly string[] } | undefined }>>,
  actions: readonly { readonly name: string; readonly service: string; readonly access: string; readonly fields: readonly string[]; readonly runnable: boolean; readonly filters?: unknown; readonly people?: unknown }[],
  settings: readonly { readonly type: string; readonly perUser?: { readonly kinds: readonly string[] } | undefined }[],
): string[] {
  const own = (kind: string): boolean => services[kind]?.userSignIn === true;
  const whoAmI = Object.entries(services).flatMap(([kind, service]) => {
    const spec = service.whoAmI;
    if (spec === undefined) {
      return [];
    }
    const action = spec.action === undefined ? undefined : actions.find((candidate) => candidate.name === spec.action);
    return [
      ...(spec.action !== undefined && spec.id !== undefined && (action?.service !== kind || action.access !== "read" || !action.runnable || !action.fields.includes(spec.id))
        ? [`Service "${kind}" asks "${spec.action}" who someone is, which must be a read of it that needs no id, keeping ${spec.id}.`] : []),
      ...spec.linkKinds.filter((other) => !(other in services)).map((other) => `Service "${kind}" links accounts on "${other}", which isn't one of its services.`),
    ];
  });
  return [
    ...whoAmI,
    ...actions.filter((action) => own(action.service) && (action.filters !== undefined || action.people !== undefined))
      .map((action) => `Action "${action.name}" talks to a service people sign in to themselves, which shows each person their own data: it can't have data filters or people.`),
    ...settings.flatMap((field) => (field.perUser?.kinds ?? []).filter(own))
      .map((kind) => `Service "${kind}" is one people sign in to themselves, so it can't also be a source they add.`),
  ];
}
