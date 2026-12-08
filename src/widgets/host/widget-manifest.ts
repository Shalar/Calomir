/**
 * Purpose: The widget manifest contract: everything an (untrusted) widget package may do, declared up front.
 * Responsibilities: The zod schema for manifest.json (with cross-checks), and the schema for one widget's settings
 *                   built from its manifest.
 * Public APIs: widgetManifestSchema, WidgetManifest, WidgetAction, SettingField, ServiceEntry,
 *              isRunnableAction, settingsSchemaFor, and (from ./service-kinds) ServiceKind, UrlType,
 *              urlTypeOf, serviceSlugOf, SecretSpec, SecretType, StoredSecretType, TemplateSpec, SECRET_TYPES, secretSpecSchema,
 *              serviceEntriesOf, personalOf, hasListField, personalMaxOf, WidgetSettings, PARAM_NAME, FIELD_NAME, PathParamSpec, PATH_PLACEHOLDER, IMAGE_TYPES, ImageType,
 *              INPUT_PLACEHOLDER, placeholdersIn
 * Dependencies: zod, @diademwom/repo-client (isVersion), ./service-kinds, ./data-filters, ./people-views, ./xml-request
 * Notes: Validated at upload and at every start. Widgets run only in a sandboxed iframe; the server runs no widget
 *        code. A widget reaches a service only through a declared action: fixed method and path, typed parameters,
 *        the response fields kept, and optional data filters the host applies for each viewer.
 *        `requires` names the oldest Calomir a package works with; installing refuses it on an older one.
 *        Actions are "read" (GET) or "write" (changes data; never allowed for guests). Secrets are referenced by the
 *        settings' service entries and added to requests by the host as each service kind's `secret` says. Each
 *        service says which address it takes (`url`: "base" or "full"; a template defaults to "full").
 */
import { isVersion } from "@diademwom/repo-client";
import { z } from "zod";
import { dataFilterSchema, filterIssues } from "./data-filters.js";
import { peopleIssues, peopleSchema } from "./people-views.js";
import { fixedHeadersSchema, xmlBodySchema, xmlRequestIssues } from "./xml-request.js";
import { serviceKindSchema, urlTypeOf, userSignInIssues } from "./service-kinds.js";

const key = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, "Use camelCase letters and digits, starting with a letter.");
const label = z.string().trim().min(1).max(80);
export const PARAM_NAME = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;
/** A query parameter's or body field's name as the service spells it: also "_", "-" and "." (Tautulli's time_range). */
export const FIELD_NAME = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/;
const fieldPath = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z][A-Za-z0-9_-]*)*$/, "Field paths look like series.title.");
/** A kept field: like fieldPath, and "*" stands for every key of an object (result.torrents.*.name). */
const keptField = z.string().max(200).regex(/^([A-Za-z][A-Za-z0-9_-]*|\*)(\.([A-Za-z][A-Za-z0-9_-]*|\*))*$/, "Field paths look like series.title, with * for every key of a map.");

export { SECRET_TYPES, secretSpecSchema, serviceSlugOf, urlTypeOf, type SecretSpec, type SecretType, type ServiceKind, type StoredSecretType, type TemplateSpec, type UrlType } from "./service-kinds.js";

/** A read action a test can call on its own: no item ids in its path or body, and no picture or bare status. */
export function isRunnableAction(action: WidgetAction): boolean {
  const bodyFixed = Object.values(action.body ?? {}).every((spec) => spec.type === "fixed" || spec.type === "json") && Object.keys(action.inputs).length === 0;
  return action.access === "read" && Object.keys(action.pathParams).length === 0 && bodyFixed && action.format !== "image" && action.format !== "status";
}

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
  /**
   * Several ids at once (selected torrents): at most `max`, each like an `id`. A JSON list in a JSON body; in a query
   * or form, joined with `join` (qBittorrent's "|").
   */
  z.object({ type: z.literal("ids"), maxLength: z.number().int().min(1).max(128).default(64), max: z.number().int().min(1).max(500).default(100), join: z.string().min(1).max(3).regex(/^[^A-Za-z0-9]+$/, "Join ids with punctuation, such as \",\" or \"|\".").default(",") }).strict(),
  /**
   * Free text the widget passes (a search term): up to `maxLength` characters, no control characters or line
   * breaks. Always sent encoded for where it goes; never in a path.
   */
  z.object({ type: z.literal("text"), maxLength: z.number().int().min(1).max(500).default(200) }).strict(),
  /** Always sent with this value; the widget can't change it. */
  z.object({ type: z.literal("fixed"), value: z.string().max(200) }).strict(),
  /** JSON bodies only: always sent with this JSON value (objects and lists too, such as a JSON-RPC method's params). */
  z.object({ type: z.literal("json"), value: z.unknown() }).strict()
    .refine((spec) => { const text = JSON.stringify(spec.value) as string | undefined; return text !== undefined && text.length <= 4000; }, "A fixed JSON value must be JSON, at most 4000 characters."),
]);

export type ParamSpec = z.infer<typeof paramSchema>;

/** What an action's `inputs` may be: the typed values a widget passes (not fixed ones). */
const inputSchema = paramSchema.refine((spec) => spec.type !== "fixed" && spec.type !== "json", "An input is a value the widget passes: not fixed or json.");

/** A string in a fixed JSON value that stands for an input: exactly "{name}". */
export const INPUT_PLACEHOLDER = /^\{([a-zA-Z][a-zA-Z0-9]{0,39})\}$/;

/** The input names a fixed JSON value uses. */
export function placeholdersIn(value: unknown): string[] {
  if (typeof value === "string") {
    const match = INPUT_PLACEHOLDER.exec(value);
    return match === null ? [] : [match[1] ?? ""];
  }
  if (Array.isArray(value)) {
    return value.flatMap(placeholdersIn);
  }
  return typeof value === "object" && value !== null ? Object.values(value).flatMap(placeholdersIn) : [];
}

/** A value a widget puts into the path: an id, letters, digits, "-" and "_" only, so it can't reach another endpoint. */
const pathParamSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("id"), maxLength: z.number().int().min(1).max(128).default(64) }).strict(),
  /**
   * A file name (a poster's "abc123.jpg"): like an id, with dots between its parts, never at the start or doubled,
   * so it can't climb out of its folder.
   */
  z.object({ type: z.literal("file"), maxLength: z.number().int().min(1).max(200).default(128) }).strict(),
]);

export type PathParamSpec = z.infer<typeof pathParamSchema>;

/** `{name}` placeholders in a path, each a whole segment. */
export const PATH_PLACEHOLDER = /\{([a-zA-Z][a-zA-Z0-9]{0,39})\}/g;

/** Image types an `image` action may accept. SVG must be asked for; it's then checked for active content. */
export const IMAGE_TYPES = ["png", "jpeg", "webp", "gif", "svg"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

const actionSchema = z.object({
  name: key,
  service: key,
  access: z.enum(["read", "write"]).default("read"),
  /** PROPFIND and REPORT are WebDAV and CalDAV queries: reads that send an XML body. */
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "PROPFIND", "REPORT"]),
  /**
   * Added to the service address; "" calls the address itself (a service whose address names the resource). Fixed,
   * except for `{name}` segments filled from `pathParams`.
   */
  path: z.string().max(500).regex(/^(\/(?:[A-Za-z0-9/_.-]|\{[a-zA-Z][a-zA-Z0-9]{0,39}\})*)?$/, "Paths are fixed: no query; only {name} segments can vary."),
  pathParams: z.record(z.string().regex(PARAM_NAME), pathParamSchema).default({}),
  query: z.record(z.string().regex(FIELD_NAME), paramSchema).default({}),
  /** Write actions only: the JSON body's fields. */
  body: z.record(z.string().regex(FIELD_NAME), paramSchema).optional(),
  /**
   * Values the widget passes (with the body's) that go inside the body's fixed JSON: a string exactly "{name}" in a
   * `json` value is replaced by the checked value, keeping its JSON type (JSON-RPC's `"params": [["{hash}"]]`).
   */
  inputs: z.record(z.string().regex(PARAM_NAME), inputSchema).default({}),
  /** How the body is sent: JSON (the default) or a form (application/x-www-form-urlencoded). */
  bodyFormat: z.enum(["json", "form"]).default("json"),
  /** Instead of `body`: a fixed XML document (XML-RPC, SOAP, WebDAV), with "{name}" where each input goes, escaped. */
  xml: xmlBodySchema.optional(),
  /** Fixed request headers (SOAPAction, Depth); never credentials or the request's own (see xml-request.ts). */
  headers: fixedHeadersSchema.optional(),
  /** Response fields kept (dot paths; arrays are walked). Everything else is dropped. */
  fields: z.array(keptField).max(80),
  /** How long the full response is shared from the server's cache (reads only). */
  cacheSeconds: z.number().int().min(0).max(3600).default(0),
  /** Which items each group or person sees, applied by the host on every read (see data-filters.ts). */
  filters: z.array(dataFilterSchema).max(8).optional(),
  /** Where people appear in the answer, so each group sees names as its people view says (see people-views.ts). */
  people: z.array(peopleSchema).min(1).max(4).optional(),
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
  /**
   * Storage shared by everyone who sees the widget (a household's to-do list): its size in bytes and what it's for
   * (shown in review). Everyone who sees the widget reads it; only those who may change data write it.
   */
  sharedStorage: z.object({ size: z.number().int().min(1024).max(1024 * 1024), purpose: z.string().trim().min(1).max(200) }).strict().optional(),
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
    const full = urlTypeOf(kind) === "full";
    if (kind.secret.type !== "template" && kind.url === undefined) {
      issue(`Service "${name}" must say which address it takes: "url": "base" or "full".`);
    }
    // Every new secret is tested before it's saved (service-tester.ts), so every service must have a test.
    if (kind.testPath === undefined && !manifest.actions.some((action) => action.service === name && isRunnableAction(action))) {
      issue(`Service "${name}" has nothing to test its secret with: give it a testPath, or a read action with no id in its path or body.`);
    }
    if (full && kind.testPath !== undefined) {
      issue(`Service "${name}" reads its full address as it is, so it can't have a testPath.`);
    }
    for (const action of full ? manifest.actions.filter((candidate) => candidate.service === name && candidate.path !== "") : []) {
      issue(`Action "${action.name}" adds a path, but service "${name}" reads its full address as it is.`);
    }
  }
  for (const action of manifest.actions) {
    if ((action.format === "ics" || action.format === "feed" || action.format === "metrics") && (action.access !== "read" || action.method !== "GET")) {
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
    if ((action.format === "image" || action.format === "status") && (action.access !== "read" || action.method !== "GET" || action.fields.length > 0 || action.filters !== undefined || action.people !== undefined)) {
      issue(`Action "${action.name}" returns ${action.format === "image" ? "an image" : "a status"}: it must be a GET read with no fields, data filters or people.`);
    }
    if (action.accept !== undefined && action.format !== "image") {
      issue(`Action "${action.name}" lists image types, but it doesn't return an image.`);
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
    if (action.access === "read" && !["GET", "POST", "PROPFIND", "REPORT"].includes(action.method)) {
      issue(`Action "${action.name}" is a read, so it must be a GET, or a POST, PROPFIND or REPORT with a fixed body (JSON-RPC, XML).`);
    }
    if ((action.method === "PROPFIND" || action.method === "REPORT") && (action.access !== "read" || action.xml === undefined)) {
      issue(`Action "${action.name}" is a ${action.method}, so it must be a read with an XML body.`);
    }
    if (action.method === "GET" && action.xml !== undefined) {
      issue(`Action "${action.name}" is a GET, so it can't have an XML body.`);
    }
    const secret = manifest.services[action.service]?.secret;
    const session = secret?.type === "login" || secret?.type === "key" ? secret.session : undefined;
    const credentialHeaders = [
      ...(secret?.type === "key" && secret.header !== undefined ? [secret.header] : []),
      ...[...(session === undefined ? [] : [session.keep]), ...(session?.alsoKeep ?? [])].flatMap((keep) => (keep.from === "header" ? [keep.name, ...(keep.sendAs === undefined ? [] : [keep.sendAs])] : keep.from === "json" ? [keep.sendAs] : [])),
    ];
    xmlRequestIssues(action, credentialHeaders).forEach(issue);
    if (action.method === "GET" && action.body !== undefined) {
      issue(`Action "${action.name}" is a GET, so it can't have a body.`);
    }
    if (action.access === "write" && action.cacheSeconds > 0) {
      issue(`Action "${action.name}" is a write: it can't be cached.`);
    }
    const used = Object.values(action.body ?? {}).flatMap((spec) => (spec.type === "json" ? placeholdersIn(spec.value) : []));
    for (const name of used.filter((one) => !(one in action.inputs))) {
      issue(`Action "${action.name}" uses "{${name}}" in its body, which isn't one of its inputs.`);
    }
    for (const name of Object.keys(action.inputs)) {
      if (!used.includes(name) && action.xml === undefined) {
        issue(`Action "${action.name}" declares input "${name}", which its body doesn't use.`);
      }
      if (name in (action.body ?? {})) {
        issue(`Action "${action.name}" has a body field and an input both named "${name}".`);
      }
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
    if ((action.filters ?? []).some((filter) => "fromItems" in filter.options) && !isRunnableAction(action)) {
      issue(`Action "${action.name}" takes filter choices from its own items, so it must be a read that needs no id.`);
    }
  }
  filterIssues(manifest.actions).forEach(issue);
  peopleIssues(manifest.actions).forEach(issue);
  userSignInIssues(manifest.services, manifest.actions.map((action) => ({ ...action, runnable: isRunnableAction(action) })), manifest.settings).forEach(issue);
});

export const widgetManifestSchema = manifestObjectSchema;

export type WidgetManifest = z.infer<typeof widgetManifestSchema>;

/** One service a widget talks to, as an admin configured it. The secret is referenced, never included. */
export interface ServiceEntry {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly url: string;
  /** The admin's secret; none for a service each person signs in to themselves (`userSignIn`). */
  readonly secretId?: string;
  /** For a template whose field is a list: the value this entry uses (one of the secret's list). */
  readonly choice?: string;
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
        // One shape per kind: a template with a list field also takes the entry's choice from that list.
        shape[field.key] = z.array(z.discriminatedUnion("kind", field.kinds.map((kind) => z.object({
          id: z.uuid(),
          name: z.string().trim().min(1).max(64),
          kind: z.literal(kind),
          url: serviceUrl,
          // A service each person signs in to themselves has no shared secret.
          ...(manifest.services[kind]?.userSignIn === true ? {} : { secretId: z.uuid() }),
          ...(hasListField(manifest, kind) ? { choice: z.string().min(1).max(500) } : {}),
        }).strict()) as unknown as [z.ZodObject, ...z.ZodObject[]])).min(field.min).max(field.max)
          .refine((entries) => new Set(entries.map((entry) => entry["id"])).size === entries.length, "Each service entry needs its own id.");
        break;
    }
  }
  return z.object(shape).strict() as unknown as z.ZodType<WidgetSettings>;
}

/** Whether a kind's secret is a template with a list field (each entry then picks one of the list). */
export function hasListField(manifest: WidgetManifest, kind: string): boolean {
  const secret = manifest.services[kind]?.secret;
  return secret?.type === "template" && secret.fields.some((field) => field.list === true);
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
