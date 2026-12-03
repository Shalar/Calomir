/**
 * Purpose: The widget manifest contract: everything an (untrusted) widget package may do, declared up front.
 * Responsibilities: The zod schema for manifest.json (with cross-checks), and the schema for one widget's settings
 *                   built from its manifest.
 * Public APIs: widgetManifestSchema, WidgetManifest, WidgetAction, ScopeFilter, SettingField, ServiceEntry,
 *              settingsSchemaFor, serviceEntriesOf, WidgetSettings, PARAM_NAME
 * Dependencies: zod
 * Notes: Validated at upload and at every start. Widgets run only in a sandboxed iframe; the server runs no widget
 *        code. A widget reaches a service only through a declared action: fixed method and path, typed parameters,
 *        the response fields kept, and an optional declarative scope filter the host applies for each viewer.
 *        Actions are "read" (GET) or "write" (changes data; never allowed for guests). Secrets are referenced by the
 *        settings' service entries and added to requests by the host, in the header the service kind names.
 */
import { z } from "zod";

const key = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, "Use camelCase letters and digits, starting with a letter.");
const label = z.string().trim().min(1).max(80);
export const PARAM_NAME = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;
const fieldPath = z.string().regex(/^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)*$/, "Field paths look like series.title.");

const serviceKindSchema = z.object({
  label,
  /**
   * Where the secret goes: in a header (an API key), or "url": the secret *is* the address to fetch (a private feed
   * link, such as an iCalendar subscription), sent only if its origin is one the secret allows.
   */
  secretPlacement: z.enum(["header", "url"]).default("header"),
  /** The header Calomir puts the secret in, e.g. X-Api-Key (header placement only). */
  secretHeader: z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/).optional(),
  /** Sent before the secret in its header, e.g. "Bearer" for "Authorization: Bearer <token>" (header placement only). */
  secretScheme: z.enum(["Bearer"]).optional(),
  /** A GET path for the admin's "Test" button (only the status is shown). */
  testPath: z.string().regex(/^\/[A-Za-z0-9/_.-]*$/).optional(),
}).strict();

const settingFieldSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("number"), key, label, min: z.number().int(), max: z.number().int(), default: z.number().int() }).strict(),
  z.object({ type: z.literal("boolean"), key, label, default: z.boolean() }).strict(),
  z.object({ type: z.literal("text"), key, label, maxLength: z.number().int().min(1).max(500), default: z.string() }).strict(),
  z.object({ type: z.literal("enum"), key, label, options: z.array(z.string().min(1).max(40)).min(1).max(20), default: z.string() }).strict(),
  /** Service entries admins fill in: name, kind, address and the secret to use. */
  z.object({ type: z.literal("services"), key, label, kinds: z.array(key).min(1), min: z.number().int().min(0), max: z.number().int().min(1).max(10) }).strict(),
]);

export type SettingField = z.infer<typeof settingFieldSchema>;

const paramSchema = z.discriminatedUnion("type", [
  /** An ISO 8601 date-time the widget passes. */
  z.object({ type: z.literal("datetime") }).strict(),
  z.object({ type: z.literal("boolean") }).strict(),
  z.object({ type: z.literal("integer"), min: z.number().int(), max: z.number().int() }).strict(),
  z.object({ type: z.literal("enum"), values: z.array(z.string().min(1).max(60)).min(1).max(50) }).strict(),
  /** Always sent with this value; the widget can't change it. */
  z.object({ type: z.literal("fixed"), value: z.string().max(200) }).strict(),
]);

export type ParamSpec = z.infer<typeof paramSchema>;

/** Declarative per-viewer filters the host applies to an action's response on every read. */
const scopeFilterSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("tags"),
    /** Path, inside each item, to its list of tag ids (e.g. series.tags). */
    itemTagsPath: fieldPath,
    /** The read action listing the service's tags, and which of its fields hold the id and label. */
    tagSource: z.object({ action: key, idField: fieldPath, labelField: fieldPath }).strict(),
    /** Offer a "No tag" scope for items without tags. */
    untagged: z.boolean(),
  }).strict(),
]);

export type ScopeFilter = z.infer<typeof scopeFilterSchema>;

const actionSchema = z.object({
  name: key,
  service: key,
  access: z.enum(["read", "write"]).default("read"),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  /** Added to the service address; "" calls the address itself (a service whose address names the resource). */
  path: z.string().regex(/^(\/[A-Za-z0-9/_.-]*)?$/, "Paths are fixed: no query, no parameters."),
  query: z.record(z.string().regex(PARAM_NAME), paramSchema).default({}),
  /** Write actions only: the JSON body's fields. */
  body: z.record(z.string().regex(PARAM_NAME), paramSchema).optional(),
  /** Response fields kept (dot paths; arrays are walked). Everything else is dropped. */
  fields: z.array(fieldPath).max(80),
  /** How long the full response is shared from the server's cache (reads only). */
  cacheSeconds: z.number().int().min(0).max(3600).default(0),
  scope: scopeFilterSchema.optional(),
  /** "ics": the response is an iCalendar feed the host parses into events (uid, summary, start, end, allDay, location). */
  format: z.enum(["json", "ics"]).default("json"),
}).strict();

export type WidgetAction = z.infer<typeof actionSchema>;

export const widgetManifestSchema = z.object({
  sdk: z.literal(1),
  id: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
  version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/),
  title: label,
  description: z.string().trim().min(1).max(500),
  services: z.record(key, serviceKindSchema),
  settings: z.array(settingFieldSchema).max(20),
  actions: z.array(actionSchema).max(30),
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
    }
  }
  for (const [name, kind] of Object.entries(manifest.services)) {
    if (kind.secretPlacement === "header" && kind.secretHeader === undefined) {
      issue(`Service "${name}" needs a secretHeader.`);
    }
    if (kind.secretPlacement === "url" && kind.secretScheme !== undefined) {
      issue(`Service "${name}" takes its address from the secret, so it can't have a secretScheme.`);
    }
    if (kind.secretPlacement === "url" && kind.testPath !== undefined) {
      issue(`Service "${name}" takes its address from the secret, so it can't have a testPath.`);
    }
  }
  for (const action of manifest.actions) {
    const placement = manifest.services[action.service]?.secretPlacement;
    if ((action.format === "ics" || placement === "url") && (action.access !== "read" || action.method !== "GET")) {
      issue(`Action "${action.name}" reads a feed, so it must be a GET read.`);
    }
    if (placement === "url" && action.format !== "ics") {
      issue(`Action "${action.name}" fetches the secret's own address, which is only allowed for iCalendar feeds (format "ics").`);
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
    if (action.access === "read" && (action.method !== "GET" || action.body !== undefined)) {
      issue(`Action "${action.name}" is a read, so it must be a GET without a body.`);
    }
    if (action.access === "write" && (action.method === "GET" || action.cacheSeconds > 0 || action.scope !== undefined)) {
      issue(`Action "${action.name}" is a write: it can't be a GET, be cached or have a scope filter.`);
    }
    if (action.scope !== undefined && !action.fields.includes(action.scope.itemTagsPath)) {
      issue(`Action "${action.name}" filters on "${action.scope.itemTagsPath}", which isn't in its fields.`);
    }
  }
  for (const action of manifest.actions) {
    const source = action.scope?.tagSource;
    if (source === undefined) {
      continue;
    }
    const tags = manifest.actions.find((candidate) => candidate.name === source.action);
    if (tags?.access !== "read" || tags.service !== action.service || tags.scope !== undefined
      || !tags.fields.includes(source.idField) || !tags.fields.includes(source.labelField)) {
      issue(`Action "${action.name}" takes its tags from "${source.action}", which must be an unfiltered read of the same service keeping ${source.idField} and ${source.labelField}.`);
    }
  }
});

export type WidgetManifest = z.infer<typeof widgetManifestSchema>;

/** One service a widget talks to, as an admin configured it. The secret is referenced, never included. */
export interface ServiceEntry {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly url: string;
  readonly secretId: string;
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
        shape[field.key] = z.array(z.object({
          id: z.uuid(),
          name: z.string().trim().min(1).max(64),
          kind: z.enum(field.kinds as [string, ...string[]]),
          url: serviceUrl,
          secretId: z.uuid(),
        }).strict()).min(field.min).max(field.max)
          .refine((entries) => new Set(entries.map((entry) => entry.id)).size === entries.length, "Each service entry needs its own id.");
        break;
    }
  }
  return z.object(shape).strict() as unknown as z.ZodType<WidgetSettings>;
}

/** The service entries in a widget's (already validated) settings. */
export function serviceEntriesOf(manifest: WidgetManifest, settings: WidgetSettings): ServiceEntry[] {
  const field = manifest.settings.find((candidate) => candidate.type === "services");
  const value = field === undefined ? undefined : settings[field.key];
  return Array.isArray(value) ? [...(value as readonly ServiceEntry[])] : [];
}
