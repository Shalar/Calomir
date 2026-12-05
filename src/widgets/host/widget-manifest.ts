/**
 * Purpose: The widget manifest contract: everything an (untrusted) widget package may do, declared up front.
 * Responsibilities: The zod schema for manifest.json (with cross-checks), and the schema for one widget's settings
 *                   built from its manifest.
 * Public APIs: widgetManifestSchema, WidgetManifest, WidgetAction, ScopeFilter, SettingField, ServiceEntry,
 *              ServiceKind, UrlType, urlTypeOf, legacyManifestSchema, SecretSpec, SecretType, StoredSecretType, SECRET_TYPES, secretSpecSchema, settingsSchemaFor,
 *              serviceEntriesOf, personalOf, joinPath, personalMaxOf, WidgetSettings, PARAM_NAME, PathParamSpec, PATH_PLACEHOLDER, IMAGE_TYPES, ImageType
 * Dependencies: zod
 * Notes: Validated at upload and at every start. Widgets run only in a sandboxed iframe; the server runs no widget
 *        code. A widget reaches a service only through a declared action: fixed method and path, typed parameters,
 *        the response fields kept, and an optional declarative scope filter the host applies for each viewer.
 *        `requires` names the oldest Calomir a package works with; installing refuses it on an older one.
 *        Actions are "read" (GET) or "write" (changes data; never allowed for guests). Secrets are referenced by the
 *        settings' service entries and added to requests by the host as each service kind's `secret` says; older
 *        manifests' secretPlacement/secretHeader/secretScheme are read as the matching `secret`. Each service
 *        says which address it takes (`url`: "base" or "full"; none when its secret is the address). Packages
 *        stored before that no longer load; legacyManifestSchema reads them for data upgrades only.
 */
import { isVersion } from "@diademwom/repo-client";
import { z } from "zod";

const key = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, "Use camelCase letters and digits, starting with a letter.");
const label = z.string().trim().min(1).max(80);
export const PARAM_NAME = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;
const fieldPath = z.string().regex(/^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)*$/, "Field paths look like series.title.");
/** A kept field: like fieldPath, and "*" stands for every key of an object (result.torrents.*.name). */
const keptField = z.string().max(200).regex(/^([A-Za-z][A-Za-z0-9]*|\*)(\.([A-Za-z][A-Za-z0-9]*|\*))*$/, "Field paths look like series.title, with * for every key of a map.");

/** A header name Calomir may put a credential in. */
const headerName = z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/);
/** Printable text around "{secret}", e.g. 'MediaBrowser Token="{secret}"'. */
const secretFormat = z.string().max(200).regex(/^[\x20-\x7E]*$/, "Use printable characters only.")
  .refine((value) => value.split("{secret}").length === 2, "Put {secret} in the format exactly once.");
const secretHelp = z.string().trim().min(1).max(200);
/** A query parameter a key may travel in (SABnzbd's "apikey"): the key is then part of the address. */
const queryName = z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/);
const servicePath = z.string().max(500).regex(/^\/[A-Za-z0-9/_.:-]*$/, "Give a fixed path such as /api/v2/auth/login.");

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

/**
 * What a service needs to sign in, and how Calomir sends it. Admins enter it in a form shaped by this:
 * - "key": one value (an API key or token) sent in `header`, optionally inside `format`;
 * - "login": a username and password, sent as HTTP Basic authentication;
 * - "address": the secret is a private address (a feed link) that Calomir fetches itself.
 */
export const secretSpecSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("key"), label: label.optional(), help: secretHelp.optional(), header: headerName.optional(), query: queryName.optional(), format: secretFormat.optional() }).strict()
    .refine((spec) => (spec.header === undefined) !== (spec.query === undefined), "A key goes in a header or a query parameter: name exactly one."),
  z.object({ type: z.literal("login"), label: label.optional(), help: secretHelp.optional(), session: sessionSchema.optional() }).strict(),
  z.object({ type: z.literal("address"), label: label.optional(), help: secretHelp.optional() }).strict(),
  /** No secret: a public service (weather, a status page, a feed); its address is still fixed by the admin. */
  z.object({ type: z.literal("none") }).strict(),
]);

export type SecretSpec = z.infer<typeof secretSpecSchema>;
export type SecretType = SecretSpec["type"];
/** The types a stored secret can have (a "none" service has no secret). */
export type StoredSecretType = Exclude<SecretType, "none">;
export const SECRET_TYPES: readonly StoredSecretType[] = ["key", "login", "address"];

/**
 * Manifests written before typed secrets said secretPlacement/secretHeader/secretScheme; they're read as the matching
 * `secret`. Anything that doesn't map cleanly is left in place for the strict schema to refuse.
 */
function upgradeLegacySecret(value: unknown): unknown {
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
    return secretHeader === undefined && secretScheme === undefined ? { ...rest, secret: { type: "address" } } : value;
  }
  if ((secretPlacement !== undefined && secretPlacement !== "header") || (secretScheme !== undefined && secretScheme !== "Bearer")) {
    return value;
  }
  return { ...rest, secret: { type: "key", header: secretHeader, ...(secretScheme === "Bearer" ? { format: "Bearer {secret}" } : {}) } };
}

const serviceKindSchema = z.preprocess(upgradeLegacySecret, z.object({
  label,
  secret: secretSpecSchema,
  /**
   * The address the widget takes: "base" (a service's base address it adds its actions' paths to) or "full" (an
   * address it reads as it is; its actions' paths are empty). A service whose secret is an address declares neither:
   * the secret is its address. Required for every other service.
   */
  url: z.enum(["base", "full"]).optional(),
  /** A GET path for the admin's "Test" button (only the status is shown). */
  testPath: z.string().regex(/^\/[A-Za-z0-9/_.-]*$/).optional(),
}).strict());

/** What a service's address is: built on ("base"), read as it is ("full"), or the secret itself ("secret"). */
export type UrlType = "base" | "full" | "secret";

export function urlTypeOf(kind: ServiceKind): UrlType {
  return kind.secret.type === "address" ? "secret" : kind.url ?? "base";
}

/** Gives a stored older manifest's services the `url` their actions imply: "full" when they all have an empty path. */
function upgradeLegacyUrls(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("services" in value) || typeof value.services !== "object" || value.services === null) {
    return value;
  }
  const actions = "actions" in value && Array.isArray(value.actions) ? (value.actions as unknown[]) : [];
  const pathsOf = (name: string): unknown[] => actions.flatMap((action) =>
    (typeof action === "object" && action !== null && "service" in action && action.service === name ? ["path" in action ? action.path : undefined] : []));
  const services = Object.fromEntries(Object.entries(value.services as Record<string, unknown>).map(([name, kind]) => {
    if (typeof kind !== "object" || kind === null || "url" in kind) {
      return [name, kind];
    }
    const record = kind as Record<string, unknown>;
    const secret = record["secret"];
    const takesAddress = (typeof secret === "object" && secret !== null && "type" in secret && secret.type === "address")
      || (secret === undefined && record["secretPlacement"] === "url" && record["secretHeader"] === undefined && record["secretScheme"] === undefined);
    if (takesAddress) {
      return [name, kind];
    }
    const paths = pathsOf(name);
    return [name, { ...record, url: paths.length > 0 && paths.every((path) => path === "") ? "full" : "base" }];
  }));
  return { ...value, services };
}

export type ServiceKind = z.infer<typeof serviceKindSchema>;

const settingFieldSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("number"), key, label, min: z.number().int(), max: z.number().int(), default: z.number().int() }).strict(),
  z.object({ type: z.literal("boolean"), key, label, default: z.boolean() }).strict(),
  z.object({ type: z.literal("text"), key, label, maxLength: z.number().int().min(1).max(500), default: z.string() }).strict(),
  z.object({ type: z.literal("enum"), key, label, options: z.array(z.string().min(1).max(40)).min(1).max(20), default: z.string() }).strict(),
  /** Service entries admins fill in: name, kind, address and the secret to use. */
  z.object({
    type: z.literal("services"), key, label, kinds: z.array(key).min(1), min: z.number().int().min(0), max: z.number().int().min(1).max(10),
    /** Kinds people may add as their own sources (where an admin lets them), and at most how many each. */
    perUser: z.object({ kinds: z.array(key).min(1), max: z.number().int().min(1).max(20) }).strict().optional(),
  }).strict(),
]);

export type SettingField = z.infer<typeof settingFieldSchema>;

const paramSchema = z.discriminatedUnion("type", [
  /** An ISO 8601 date-time the widget passes. */
  z.object({ type: z.literal("datetime") }).strict(),
  z.object({ type: z.literal("boolean") }).strict(),
  z.object({ type: z.literal("integer"), min: z.number().int(), max: z.number().int() }).strict(),
  z.object({ type: z.literal("enum"), values: z.array(z.string().min(1).max(60)).min(1).max(50) }).strict(),
  /** An id the widget passes: letters, digits, "-" and "_" (a torrent hash, an item id). */
  z.object({ type: z.literal("id"), maxLength: z.number().int().min(1).max(128).default(64) }).strict(),
  /** Always sent with this value; the widget can't change it. */
  z.object({ type: z.literal("fixed"), value: z.string().max(200) }).strict(),
  /** JSON bodies only: always sent with this JSON value (objects and lists too, such as a JSON-RPC method's params). */
  z.object({ type: z.literal("json"), value: z.unknown() }).strict()
    .refine((spec) => { const text = JSON.stringify(spec.value) as string | undefined; return text !== undefined && text.length <= 4000; }, "A fixed JSON value must be JSON, at most 4000 characters."),
]);

export type ParamSpec = z.infer<typeof paramSchema>;

/** A value a widget puts into the path: an id, letters, digits, "-" and "_" only, so it can't reach another endpoint. */
const pathParamSchema = z.object({ type: z.literal("id"), maxLength: z.number().int().min(1).max(128).default(64) }).strict();

export type PathParamSpec = z.infer<typeof pathParamSchema>;

/** `{name}` placeholders in a path, each a whole segment. */
export const PATH_PLACEHOLDER = /\{([a-zA-Z][a-zA-Z0-9]{0,39})\}/g;

/** Image types an `image` action may accept. SVG must be asked for; it's then checked for active content. */
export const IMAGE_TYPES = ["png", "jpeg", "webp", "gif", "svg"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

/** Declarative per-viewer filters the host applies to an action's response on every read. */
const scopeFilterSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("tags"),
    /** Where the list of items is in the answer (e.g. MediaContainer.Metadata); the answer itself when absent. */
    listPath: fieldPath.optional(),
    /** Path, inside each item, to its tag ids (e.g. series.tags), or to a single one (e.g. librarySectionID). */
    itemTagsPath: fieldPath,
    /**
     * The read action listing the service's tags (where its list is, if not the answer itself), and which of its
     * fields hold the id and label.
     */
    tagSource: z.object({ action: key, listPath: fieldPath.optional(), idField: fieldPath, labelField: fieldPath }).strict(),
    /** Offer a "No tag" scope for items without tags. */
    untagged: z.boolean(),
  }).strict(),
]);

export type ScopeFilter = z.infer<typeof scopeFilterSchema>;

/** A field's full path in the answer: under `list` when the items sit in a list inside it. */
export function joinPath(list: string | undefined, field: string): string {
  return list === undefined ? field : `${list}.${field}`;
}

const actionSchema = z.object({
  name: key,
  service: key,
  access: z.enum(["read", "write"]).default("read"),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  /**
   * Added to the service address; "" calls the address itself (a service whose address names the resource). Fixed,
   * except for `{name}` segments filled from `pathParams`.
   */
  path: z.string().max(500).regex(/^(\/(?:[A-Za-z0-9/_.-]|\{[a-zA-Z][a-zA-Z0-9]{0,39}\})*)?$/, "Paths are fixed: no query; only {name} segments can vary."),
  pathParams: z.record(z.string().regex(PARAM_NAME), pathParamSchema).default({}),
  query: z.record(z.string().regex(PARAM_NAME), paramSchema).default({}),
  /** Write actions only: the JSON body's fields. */
  body: z.record(z.string().regex(PARAM_NAME), paramSchema).optional(),
  /** How the body is sent: JSON (the default) or a form (application/x-www-form-urlencoded). */
  bodyFormat: z.enum(["json", "form"]).default("json"),
  /** Response fields kept (dot paths; arrays are walked). Everything else is dropped. */
  fields: z.array(keptField).max(80),
  /** How long the full response is shared from the server's cache (reads only). */
  cacheSeconds: z.number().int().min(0).max(3600).default(0),
  scope: scopeFilterSchema.optional(),
  /**
   * "ics": the response is an iCalendar feed the host parses into events (uid, summary, start, end, allDay, location).
   * "feed": an RSS or Atom feed the host parses into items (id, title, link, date, summary, author).
   * "xml": an XML answer the host turns into JSON (see xml-document.ts), then projected and filtered like JSON.
   * "metrics": a Prometheus text page, as samples { name, labels, value } of the metrics named in `metrics`.
   * "image": the response is an image the host checks and hands over as a data: URL (`accept` lists the types).
   * "status": the body isn't read; the widget gets whether the service answered, its HTTP status and the time taken.
   */
  format: z.enum(["json", "ics", "feed", "xml", "metrics", "image", "status"]).default("json"),
  accept: z.array(z.enum(IMAGE_TYPES)).min(1).max(IMAGE_TYPES.length).optional(),
  /** "xml" only: paths (converted names, from the root element) that are always lists, e.g. "MediaContainer.Video". */
  lists: z.array(fieldPath).max(20).optional(),
  /** "metrics" only: the metric names kept, or prefixes ending in "*" (e.g. "node_filesystem_*"). */
  metrics: z.array(z.string().regex(/^[a-zA-Z_:][a-zA-Z0-9_:]*\*?$/, "Metric names look like node_load1, or node_filesystem_* for a prefix.")).min(1).max(50).optional(),
}).strict();

export type WidgetAction = z.infer<typeof actionSchema>;

/** A link prefix: an https:// address without credentials, query or fragment, ending in "/". */
const linkPrefix = z.string().max(500).refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "" && url.search === "" && url.hash === "" && url.pathname.endsWith("/") && url.href === value;
  } catch {
    return false;
  }
}, "Give link prefixes like https://www.imdb.com/title/ (https, ending in /).");

const manifestObjectSchema = z.object({
  sdk: z.literal(1),
  id: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
  version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/),
  /** Minimum host versions, e.g. { "calomir": "1.1.0-alpha.4" }, as repository entries give them. Other hosts aren't checked. */
  requires: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/), z.string().max(64).refine((value) => isVersion(value), "Give a version such as 1.1.0 or 1.1.0-alpha.4."))
    .refine((value) => Object.keys(value).length <= 10, "Name at most 10 apps.").optional(),
  title: label,
  description: z.string().trim().min(1).max(500),
  services: z.record(key, serviceKindSchema),
  settings: z.array(settingFieldSchema).max(20),
  actions: z.array(actionSchema).max(30),
  /** Per-user storage: its recommended size in bytes (the admin's default cap) and what it's for (shown in review). */
  storage: z.object({ perUser: z.number().int().min(1024).max(1024 * 1024), purpose: z.string().trim().min(1).max(200) }).strict().optional(),
  /** https:// prefixes of links the widget may open besides its services' own addresses (host.openLink). */
  links: z.array(linkPrefix).max(20).default([]),
  ui: z.object({ entry: z.string().regex(/^[A-Za-z0-9_-]+\.html$/), minHeight: z.number().int().min(40).max(2000).default(160), wide: z.boolean().default(false) }).strict(),
}).strict().superRefine((manifest, context) => {
  const issue = (message: string): void => { context.addIssue({ code: "custom", message }); };
  const seen = new Set<string>();
  for (const field of manifest.settings) {
    if (seen.has(field.key)) {
      issue(`Duplicate setting "${field.key}".`);
    }
    seen.add(field.key);
    if (field.type === "services") {
      for (const kind of field.kinds.filter((candidate) => !(candidate in manifest.services))) {
        issue(`Setting "${field.key}" names service kind "${kind}", which isn't declared in services.`);
      }
      for (const kind of (field.perUser?.kinds ?? []).filter((candidate) => !field.kinds.includes(candidate))) {
        issue(`Setting "${field.key}" lets people add "${kind}", which isn't one of its kinds.`);
      }
    }
  }
  for (const [name, kind] of Object.entries(manifest.services)) {
    if (kind.secret.type === "address" && kind.testPath !== undefined) {
      issue(`Service "${name}" takes its address from the secret, so it can't have a testPath.`);
    }
    if (kind.secret.type === "address" && kind.url !== undefined) {
      issue(`Service "${name}" takes its address from the secret, so it doesn't declare a url type.`);
    }
    if (kind.secret.type !== "address" && kind.url === undefined) {
      issue(`Service "${name}" must say which address it takes: "url": "base" or "full".`);
    }
    if (kind.url === "full" && kind.testPath !== undefined) {
      issue(`Service "${name}" reads its full address as it is, so it can't have a testPath.`);
    }
    for (const action of kind.url === "full" ? manifest.actions.filter((candidate) => candidate.service === name && candidate.path !== "") : []) {
      issue(`Action "${action.name}" adds a path, but service "${name}" reads its full address as it is ("url": "full").`);
    }
  }
  for (const action of manifest.actions) {
    const secretType = manifest.services[action.service]?.secret.type;
    if ((action.format === "ics" || action.format === "feed" || action.format === "metrics" || secretType === "address") && (action.access !== "read" || action.method !== "GET")) {
      issue(`Action "${action.name}" reads a feed or page, so it must be a GET read.`);
    }
    if (action.lists !== undefined && action.format !== "xml") {
      issue(`Action "${action.name}" lists paths that are always lists, which only XML answers need (format "xml").`);
    }
    if ((action.metrics !== undefined) !== (action.format === "metrics")) {
      issue(action.format === "metrics" ? `Action "${action.name}" reads metrics, so it must name the ones it keeps in "metrics".` : `Action "${action.name}" names metrics, but it doesn't read them (format "metrics").`);
    }
    const placeholders = [...action.path.matchAll(PATH_PLACEHOLDER)].map((match) => match[1] ?? "");
    for (const name of placeholders) {
      if (!new RegExp(`(^|/)\\{${name}\\}(/|$)`).test(action.path)) {
        issue(`Action "${action.name}": {${name}} must be a whole path segment.`);
      }
      if (!(name in action.pathParams)) {
        issue(`Action "${action.name}" uses {${name}} in its path, which isn't in its pathParams.`);
      }
    }
    for (const name of Object.keys(action.pathParams).filter((candidate) => !placeholders.includes(candidate))) {
      issue(`Action "${action.name}" declares path parameter "${name}", which its path doesn't use.`);
    }
    if (new Set(placeholders).size !== placeholders.length) {
      issue(`Action "${action.name}" uses a path parameter twice.`);
    }
    if (placeholders.length > 0 && secretType === "address") {
      issue(`Action "${action.name}" fetches the secret's own address, so its path can't have parameters.`);
    }
    if ((action.format === "image" || action.format === "status") && (action.access !== "read" || action.method !== "GET" || action.fields.length > 0 || action.scope !== undefined || secretType === "address")) {
      issue(`Action "${action.name}" returns ${action.format === "image" ? "an image" : "a status"}: it must be a GET read with no fields or scope filter, of a service that isn't a private address.`);
    }
    if (action.accept !== undefined && action.format !== "image") {
      issue(`Action "${action.name}" lists image types, but it doesn't return an image.`);
    }
    if (secretType === "address" && action.format !== "ics" && action.format !== "feed") {
      issue(`Action "${action.name}" fetches the secret's own address, which is only allowed for iCalendar, RSS and Atom feeds (format "ics" or "feed").`);
    }
  }
  if (manifest.settings.filter((field) => field.type === "services").length > 1) {
    issue("Only one services setting is allowed.");
  }
  const names = new Set<string>();
  for (const action of manifest.actions) {
    if (names.has(action.name)) {
      issue(`Duplicate action "${action.name}".`);
    }
    names.add(action.name);
    if (!(action.service in manifest.services)) {
      issue(`Action "${action.name}" uses service kind "${action.service}", which isn't declared in services.`);
    }
    if (action.access === "read" && action.method !== "GET" && action.method !== "POST") {
      issue(`Action "${action.name}" is a read, so it must be a GET, or a POST with a fixed body (JSON-RPC).`);
    }
    if (action.method === "GET" && action.body !== undefined) {
      issue(`Action "${action.name}" is a GET, so it can't have a body.`);
    }
    if (action.access === "write" && (action.cacheSeconds > 0 || action.scope !== undefined)) {
      issue(`Action "${action.name}" is a write: it can't be cached or have a scope filter.`);
    }
    if (Object.values(action.body ?? {}).some((spec) => spec.type === "json") && action.bodyFormat !== "json") {
      issue(`Action "${action.name}" sends a form, which can't hold fixed JSON values.`);
    }
    if (Object.values(action.query).some((spec) => spec.type === "json")) {
      issue(`Action "${action.name}": fixed JSON values only go in a JSON body.`);
    }
    const keyParam = manifest.services[action.service]?.secret;
    if (keyParam?.type === "key" && keyParam.query !== undefined && keyParam.query in action.query) {
      issue(`Action "${action.name}" has a query parameter named like its service's key ("${keyParam.query}").`);
    }
    const filtered = action.scope === undefined ? undefined : joinPath(action.scope.listPath, action.scope.itemTagsPath);
    if (filtered !== undefined && !action.fields.includes(filtered)) {
      issue(`Action "${action.name}" filters on "${filtered}", which isn't in its fields.`);
    }
  }
  for (const action of manifest.actions) {
    const source = action.scope?.tagSource;
    if (source === undefined) {
      continue;
    }
    const tags = manifest.actions.find((candidate) => candidate.name === source.action);
    const idField = joinPath(source.listPath, source.idField);
    const labelField = joinPath(source.listPath, source.labelField);
    if (tags?.access !== "read" || tags.service !== action.service || tags.scope !== undefined
      || !tags.fields.includes(idField) || !tags.fields.includes(labelField)) {
      issue(`Action "${action.name}" takes its tags from "${source.action}", which must be an unfiltered read of the same service keeping ${idField} and ${labelField}.`);
    }
  }
});

export const widgetManifestSchema = manifestObjectSchema;

/**
 * For one-time data upgrades only: also reads packages stored before services declared `url`, giving each the type
 * its actions imply. Such packages no longer load; this lets an upgrade still see what they were.
 */
export const legacyManifestSchema = z.preprocess(upgradeLegacyUrls, manifestObjectSchema);

export type WidgetManifest = z.infer<typeof widgetManifestSchema>;

/** One service a widget talks to, as an admin configured it. The secret is referenced, never included. */
export interface ServiceEntry {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly url: string;
  /** Absent for a service whose kind takes no secret. */
  readonly secretId?: string;
}

export type WidgetSettings = Readonly<Record<string, number | boolean | string | readonly ServiceEntry[]>>;

const serviceUrl = z.url({ protocol: /^https?$/, error: "Enter an http:// or https:// address." })
  .max(2000)
  .refine((value) => { const url = new URL(value); return url.username === "" && url.password === "" && url.search === "" && url.hash === ""; }, "Leave out user names, passwords, ? and # in the address.")
  .transform((value) => value.replace(/\/+$/, ""));

/** The zod schema for one widget type's settings. Missing plain values take the field's default. */
export function settingsSchemaFor(manifest: WidgetManifest): z.ZodType<WidgetSettings> {
  const shape: Record<string, z.ZodType> = {};
  for (const field of manifest.settings) {
    switch (field.type) {
      case "number":
        shape[field.key] = z.number().int().min(field.min).max(field.max).default(field.default);
        break;
      case "boolean":
        shape[field.key] = z.boolean().default(field.default);
        break;
      case "text":
        shape[field.key] = z.string().trim().max(field.maxLength).default(field.default);
        break;
      case "enum":
        shape[field.key] = z.enum(field.options as [string, ...string[]]).default(field.default);
        break;
      case "services":
        // One shape per kind: a kind that takes a secret requires one, a "none" kind refuses one.
        shape[field.key] = z.array(z.discriminatedUnion("kind", field.kinds.map((kind) => z.object({
          id: z.uuid(),
          name: z.string().trim().min(1).max(64),
          kind: z.literal(kind),
          url: serviceUrl,
          ...(manifest.services[kind]?.secret.type === "none" ? {} : { secretId: z.uuid() }),
        }).strict()) as unknown as [z.ZodObject, ...z.ZodObject[]])).min(field.min).max(field.max)
          .refine((entries) => new Set(entries.map((entry) => entry["id"])).size === entries.length, "Each service entry needs its own id.");
        break;
    }
  }
  return z.object(shape).strict() as unknown as z.ZodType<WidgetSettings>;
}

/** The services setting's own-source rules, if the manifest lets people add their own. */
export function personalOf(manifest: WidgetManifest): { readonly key: string; readonly kinds: readonly string[]; readonly max: number } | undefined {
  const field = manifest.settings.find((candidate) => candidate.type === "services");
  return field?.type === "services" && field.perUser !== undefined ? { key: field.key, kinds: field.perUser.kinds, max: field.perUser.max } : undefined;
}

/** The manifest's maximum of own sources per person, if it allows any. */
export function personalMaxOf(manifest: WidgetManifest): number | undefined {
  return personalOf(manifest)?.max;
}

/** The service entries in a widget's (already validated) settings. */
export function serviceEntriesOf(manifest: WidgetManifest, settings: WidgetSettings): ServiceEntry[] {
  const field = manifest.settings.find((candidate) => candidate.type === "services");
  const value = field === undefined ? undefined : settings[field.key];
  return Array.isArray(value) ? [...(value as readonly ServiceEntry[])] : [];
}
