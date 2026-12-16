/**
 * Purpose: What a widget package may do, worked out by Calomir from its manifest rather than taken from its author:
 *          for the admin's review, and to tell whether a new version asks for more than the approved one.
 * Responsibilities: Each call's permission (the request it can make, what the widget chooses in it and how far that
 *                   reaches, what comes back and who it's filtered for); each live stream's (where Calomir connects,
 *                   what it sends there, which calls it refreshes); and the set of permission keys a manifest
 *                   holds, so a version whose keys are all among the approved version's keeps its approval.
 * Public APIs: CallPermission, ChosenValue, StreamPermission, callPermissions, streamPermissions, permissionKeys,
 *              newPermissions
 * Dependencies: ./call-params, ./widget-manifest (types)
 * Notes: Keys leave out what only changes how things are worded (labels, help, purposes) and what can only narrow a
 *        widget's reach (fewer kept fields), and keep everything else exactly: any other change is new, and needs an
 *        admin's approval again.
 */
import { isOpenValue, type ParamSpec, type PathParamSpec } from "./call-params.js";
import type { WidgetAction, WidgetManifest } from "./widget-manifest.js";

/** A value the widget chooses in a call. */
export interface ChosenValue {
  readonly name: string;
  readonly where: "path" | "query" | "body";
  readonly type: string;
  /** Free text, names or JSON: the widget writes whatever it likes, rather than picking within bounds. */
  readonly open: boolean;
  /** A relative path value: the fixed part of the path it can reach anything below. */
  readonly below?: string;
  /** An enum's choices. */
  readonly choices?: readonly string[];
}

export interface CallPermission {
  readonly action: string;
  readonly service: string;
  readonly access: "read" | "write";
  readonly method: string;
  readonly path: string;
  readonly format: WidgetAction["format"];
  readonly chosen: readonly ChosenValue[];
  /** Fixed values always sent (what a JSON-RPC read asks for), as text. */
  readonly sends: string;
  readonly bodyFormat: "json" | "form" | "xml";
  /** The fields kept from the answer, or the metrics. */
  readonly keeps: readonly string[];
  readonly filters: readonly string[];
  /** The fields people are named in, shown as each viewer's people view says. */
  readonly people: readonly string[];
  readonly svg: boolean;
  /** For media: what it is. */
  readonly media?: NonNullable<WidgetAction["media"]>;
  /** For a camera: the most frames a second it asks for. */
  readonly maxFps?: number;
  /** An image or media call limited to items the viewer's answer of this action lists. */
  readonly scopedBy?: string;
}

function chosenPath(action: WidgetAction, name: string, spec: PathParamSpec): ChosenValue {
  const at = action.path.indexOf(`{${name}}`);
  return { name, where: "path", type: spec.type, open: spec.type !== "id", ...(spec.type === "path" ? { below: action.path.slice(0, Math.max(at, 0)) } : {}) };
}

function chosenValue(where: "query" | "body", name: string, spec: ParamSpec): ChosenValue {
  return { name, where, type: spec.type, open: isOpenValue(spec), ...(spec.type === "enum" ? { choices: spec.values } : {}) };
}

/** What each of the manifest's calls lets the widget do. */
export function callPermissions(manifest: WidgetManifest): CallPermission[] {
  return manifest.actions.map((action) => {
    const fixed = [...Object.entries(action.query), ...Object.entries(action.body ?? {})]
      .flatMap(([name, spec]) => (spec.type === "fixed" ? [`${name}=${spec.value}`] : spec.type === "json" ? [`${name}=${JSON.stringify(spec.value)}`] : []));
    return {
      action: action.name,
      service: manifest.services[action.service]?.label ?? action.service,
      access: action.access,
      method: action.method,
      path: action.path,
      format: action.format,
      chosen: [
        ...Object.entries(action.pathParams).map(([name, spec]) => chosenPath(action, name, spec)),
        ...Object.entries(action.query).filter(([, spec]) => spec.type !== "fixed").map(([name, spec]) => chosenValue("query", name, spec)),
        ...[...Object.entries(action.body ?? {}), ...Object.entries(action.inputs)].filter(([, spec]) => spec.type !== "fixed" && spec.type !== "json").map(([name, spec]) => chosenValue("body", name, spec)),
      ],
      sends: [...fixed, ...(action.xml === undefined ? [] : [action.xml.template])].join(" ").slice(0, 500),
      bodyFormat: action.xml !== undefined ? "xml" : action.bodyFormat,
      keeps: action.format === "metrics" ? action.metrics ?? [] : action.fields,
      filters: (action.filters ?? []).map((filter) => filter.label),
      people: (action.people ?? []).flatMap((spec) => [spec.id, ...spec.names, ...spec.images, ...spec.hidden]),
      svg: action.format === "image" && action.accept?.includes("svg") === true,
      ...(action.scope === undefined ? {} : { scopedBy: action.scope.action }),
      ...(action.format === "media" ? { media: action.media ?? "camera" } : {}),
      ...(action.maxFps === undefined ? {} : { maxFps: action.maxFps }),
    };
  });
}

/** A live stream Calomir keeps open for the widget. */
export interface StreamPermission {
  readonly name: string;
  readonly service: string;
  readonly protocol: "websocket" | "events";
  readonly path: string;
  /** What it sends once connected, as JSON ("{secret}" where the key goes). */
  readonly sends: readonly string[];
  readonly refresh: readonly string[];
}

/** What each of the manifest's live streams does. */
export function streamPermissions(manifest: WidgetManifest): StreamPermission[] {
  return manifest.streams.map((stream) => ({
    name: stream.name,
    service: manifest.services[stream.service]?.label ?? stream.service,
    protocol: stream.protocol,
    path: stream.path,
    sends: stream.send.map((message) => JSON.stringify(message)),
    refresh: stream.refresh,
  }));
}

/** Wording only: never part of what a widget may do. */
const WORDING = new Set(["label", "help", "purpose", "description"]);

/** An action's own parts that don't change what it does, or (fields) are keys of their own. */
const CALL_WORDING = new Set(["name", "cacheSeconds", "fields"]);

/** A value as stable JSON: keys sorted, wording left out. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).filter(([key, inner]) => !WORDING.has(key) && inner !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${canonical(inner)}`).join(",")}}`;
  }
  return value === undefined ? "null" : JSON.stringify(value);
}

/** Everything the manifest lets its widgets do, as keys: one per service, call, kept field, stream, link and storage. */
export function permissionKeys(manifest: WidgetManifest): Set<string> {
  const keys = new Set<string>();
  for (const [kind, service] of Object.entries(manifest.services)) {
    keys.add(`service ${kind} ${canonical(service)}`);
  }
  for (const action of manifest.actions) {
    // A call is everything about it but its name, its cache time and the fields it keeps; each kept field is its own key.
    const id = canonical(Object.fromEntries(Object.entries(action).filter(([name]) => !CALL_WORDING.has(name))));
    keys.add(`call ${id}`);
    action.fields.forEach((field) => keys.add(`keep ${id} ${field}`));
  }
  // A stream is a connection Calomir opens with the secret: any change to one is new.
  manifest.streams.forEach((stream) => keys.add(`stream ${canonical(stream)}`));
  manifest.links.forEach((link) => keys.add(`link ${link}`));
  if (manifest.storage !== undefined) {
    keys.add(`storage ${String(manifest.storage.perUser)}`);
  }
  if (manifest.sharedStorage !== undefined) {
    keys.add(`shared storage ${String(manifest.sharedStorage.size)}`);
  }
  return keys;
}

/** What `next` may do that `approved` may not, as permission keys (none: it asks for nothing new). */
export function newPermissions(approved: WidgetManifest, next: WidgetManifest): string[] {
  const before = permissionKeys(approved);
  return [...permissionKeys(next)].filter((key) => !before.has(key));
}
