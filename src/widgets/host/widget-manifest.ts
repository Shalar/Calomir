/**
 * Purpose: The widget manifest: everything an (untrusted) widget package may do, declared up front for an admin to
 *          review and Calomir to enforce.
 * Responsibilities: The schema for manifest.json (services, settings, actions, live streams, storage, links, the frame
 *                   on Home) and its cross-checks; the schema for one widget's settings built from its manifest; and
 *                   reading a widget's service entries and own-source rules from its settings.
 * Public APIs: widgetManifestSchema, WidgetManifest, SettingField, ServiceEntry, WidgetSettings, settingsSchemaFor,
 *              serviceEntriesOf, personalOf, personalMaxOf, hasListField; and, from where they're defined, WidgetAction,
 *              isRunnableAction, IMAGE_TYPES, ImageType (./widget-actions) and ServiceKind, UrlType, urlTypeOf,
 *              serviceSlugOf, SecretSpec, SecretType, StoredSecretType, TemplateSpec, SECRET_TYPES, secretSpecSchema
 *              (./service-kinds)
 * Dependencies: zod, @diademwom/repo-client (isVersion), ./widget-actions, ./widget-streams, ./service-kinds,
 *               ./data-filters, ./people-views, ./widget-layout
 * Notes: Validated at upload and at every start. The manifest says what a widget may do; it never limits how a
 *        service spells things (manifest-names.ts). What Calomir always keeps to itself: secrets (added to requests by
 *        the host, never shown to the widget), where requests go (the admin's addresses), what comes back (the fields
 *        kept, filtered per viewer), and who may change data (writes). `requires` names the oldest Calomir a package
 *        works with.
 */
import { isVersion } from "@diademwom/repo-client";
import { z } from "zod";
import { filterIssues } from "./data-filters.js";
import { peopleIssues } from "./people-views.js";
import { serviceKindSchema, urlTypeOf, userSignInIssues } from "./service-kinds.js";
import { actionIssues, actionSchema, isRunnableAction } from "./widget-actions.js";
import { scopeIssues } from "./media-scope.js";
import { checkWidgetUi, widgetUiSchema } from "./widget-layout.js";
import { streamIssues, streamSchema } from "./widget-streams.js";

export { IMAGE_TYPES, isRunnableAction, type ImageType, type WidgetAction } from "./widget-actions.js";
export { SECRET_TYPES, secretSpecSchema, serviceSlugOf, urlTypeOf, type SecretSpec, type SecretType, type ServiceKind, type StoredSecretType, type TemplateSpec, type UrlType } from "./service-kinds.js";

const key = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, "Use camelCase letters and digits, starting with a letter.");
const label = z.string().trim().min(1).max(80);

const settingFieldSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("number"), key, label, min: z.number().int(), max: z.number().int(), default: z.number().int() }).strict(),
  z.object({ type: z.literal("boolean"), key, label, default: z.boolean() }).strict(),
  z.object({ type: z.literal("text"), key, label, maxLength: z.number().int().min(1).max(10_000), default: z.string() }).strict(),
  z.object({ type: z.literal("enum"), key, label, options: z.array(z.string().min(1).max(100)).min(1).max(100), default: z.string() }).strict(),
  /** Service entries admins fill in: name, kind, address and the secret to use. */
  z.object({
    type: z.literal("services"), key, label, kinds: z.array(key).min(1), min: z.number().int().min(0), max: z.number().int().min(1).max(50),
    /** Kinds people may add as their own sources (where an admin lets them), and at most how many each. */
    perUser: z.object({ kinds: z.array(key).min(1), max: z.number().int().min(1).max(50) }).strict().optional(),
  }).strict(),
]);

export type SettingField = z.infer<typeof settingFieldSchema>;

/** A link prefix: an https:// address without credentials, query or fragment, ending in "/". */
const linkPrefix = z.string().max(500).refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "" && url.search === "" && url.hash === "" && url.pathname.endsWith("/") && url.href === value;
  } catch {
    return false;
  }
}, "Give link prefixes like https://www.imdb.com/title/ (https, ending in /).");

export const widgetManifestSchema = z.object({
  sdk: z.literal(1),
  id: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
  version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/),
  /** The oldest version of each host app the package works with, e.g. { "calomir": "1.1.0-alpha.15" }. */
  requires: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/), z.string().max(64).refine((value) => isVersion(value), "Give a version such as 1.1.0 or 1.1.0-alpha.15."))
    .refine((value) => Object.keys(value).length <= 10, "Name at most 10 apps.").optional(),
  title: label,
  description: z.string().trim().min(1).max(500),
  services: z.record(key, serviceKindSchema),
  settings: z.array(settingFieldSchema).max(50),
  actions: z.array(actionSchema).max(100),
  /** Live streams: connections Calomir keeps to a service so the widget hears of changes at once (widget-streams.ts). */
  streams: z.array(streamSchema).max(10).default([]),
  /** Storage for each person who sees the widget. */
  storage: z.object({ perUser: z.number().int().min(1024).max(1024 * 1024), purpose: z.string().trim().min(1).max(200) }).strict().optional(),
  /** Storage shared by everyone who sees the widget; only those who may change data write it. */
  sharedStorage: z.object({ size: z.number().int().min(1024).max(1024 * 1024), purpose: z.string().trim().min(1).max(200) }).strict().optional(),
  /** https:// prefixes of links the widget may open besides its services' own addresses (host.openLink). */
  links: z.array(linkPrefix).max(100).default([]),
  ui: widgetUiSchema,
}).strict().superRefine((manifest, context) => {
  const issue = (message: string): void => { context.addIssue({ code: "custom", message }); };
  checkWidgetUi(manifest.ui, manifest.settings, issue);

  const settingKeys = new Set<string>();
  for (const field of manifest.settings) {
    if (settingKeys.has(field.key)) {
      issue(`Duplicate setting "${field.key}".`);
    }
    settingKeys.add(field.key);
    if (field.type === "services") {
      for (const kind of field.kinds.filter((candidate) => !Object.hasOwn(manifest.services, candidate))) {
        issue(`Setting "${field.key}" names service kind "${kind}", which isn't declared in services.`);
      }
      for (const kind of (field.perUser?.kinds ?? []).filter((candidate) => !field.kinds.includes(candidate))) {
        issue(`Setting "${field.key}" lets people add "${kind}", which isn't one of its kinds.`);
      }
    }
  }
  if (manifest.settings.filter((field) => field.type === "services").length > 1) {
    issue("Only one services setting is allowed.");
  }

  for (const [name, kind] of Object.entries(manifest.services)) {
    const full = urlTypeOf(kind) === "full";
    if (kind.secret.type !== "template" && kind.url === undefined) {
      issue(`Service "${name}" must say which address it takes: "url": "base" or "full".`);
    }
    // Every new secret is tested before it's saved (service-tester.ts), so every service needs a way to test one.
    if (kind.testPath === undefined && !manifest.actions.some((action) => action.service === name && isRunnableAction(action))) {
      issue(`Service "${name}" has nothing to test its secret with: give it a testPath, or a read action that needs no values.`);
    }
    if (kind.testFormat !== undefined && kind.testPath === undefined) {
      issue(`Service "${name}" says what its testPath answers with, but has no testPath.`);
    }
    if (full && kind.testPath !== undefined) {
      issue(`Service "${name}" reads its full address as it is, so it can't have a testPath.`);
    }
    for (const action of full ? manifest.actions.filter((candidate) => candidate.service === name && candidate.path !== "") : []) {
      issue(`Action "${action.name}" adds a path, but service "${name}" reads its full address as it is.`);
    }
  }

  const actionNames = new Set<string>();
  for (const action of manifest.actions) {
    if (actionNames.has(action.name)) {
      issue(`Duplicate action "${action.name}".`);
    }
    actionNames.add(action.name);
    const secret = Object.hasOwn(manifest.services, action.service) ? manifest.services[action.service]?.secret : undefined;
    if (secret === undefined) {
      issue(`Action "${action.name}" uses service kind "${action.service}", which isn't declared in services.`);
    }
    const session = secret?.type === "login" || secret?.type === "key" ? secret.session : undefined;
    const credentialHeaders = [
      ...(secret?.type === "key" && secret.header !== undefined ? [secret.header] : []),
      ...[...(session === undefined ? [] : [session.keep]), ...(session?.alsoKeep ?? [])].flatMap((keep) => (keep.from === "header" ? [keep.name, ...(keep.sendAs === undefined ? [] : [keep.sendAs])] : keep.from === "json" ? [keep.sendAs] : [])),
    ];
    actionIssues(action, credentialHeaders, secret?.type === "key" ? secret.query : undefined).forEach(issue);
    scopeIssues(action, manifest.actions).forEach(issue);
  }
  streamIssues(manifest.streams, manifest.services, manifest.actions).forEach(issue);
  filterIssues(manifest.actions).forEach(issue);
  peopleIssues(manifest.actions).forEach(issue);
  userSignInIssues(manifest.services, manifest.actions.map((action) => ({ ...action, runnable: isRunnableAction(action) })), manifest.settings).forEach(issue);
});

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

