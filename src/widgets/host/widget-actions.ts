/**
 * Purpose: A widget action: one call the widget may ask Calomir to make, declared in its manifest.
 * Responsibilities: The action schema (method, fixed path, the values the widget passes, a fixed JSON or XML body,
 *                   fixed headers, the answer's format and the fields kept, data filters, people views) and its checks,
 *                   including whether its "read" can be taken at its word.
 * Public APIs: actionSchema, WidgetAction, actionIssues, isRunnableAction, IMAGE_TYPES, ImageType, PARAM_NAME
 * Dependencies: zod, ./call-params, ./data-filters, ./manifest-names, ./people-views, ./xml-request
 * Notes: A read is a GET (or a WebDAV PROPFIND or REPORT), which HTTP says changes nothing, or a POST whose body the
 *        widget only picks within bounds (JSON-RPC reads). A POST into which the widget writes free text, names or
 *        JSON could do anything the service allows, so it must be a write: only groups that may change data can
 *        call it. Everything else is the service's own spelling (manifest-names.ts).
 */
import { z } from "zod";
import { inputSchema, isOpenValue, paramSchema, pathParamSchema, PATH_PLACEHOLDER, placeholdersIn } from "./call-params.js";
import { dataFilterSchema } from "./data-filters.js";
import { fieldPath, fixedPath, keptFieldPath, paramName } from "./manifest-names.js";
import { peopleSchema } from "./people-views.js";
import { fixedHeadersSchema, xmlBodySchema, xmlRequestIssues } from "./xml-request.js";
import { scopeSchema } from "./media-scope.js";

/** The name of a path value or an input, as "{name}" placeholders spell it. */
export const PARAM_NAME = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;

const key = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, "Use camelCase letters and digits, starting with a letter.");

/** Image types an `image` action may accept. SVG must be asked for; it's then checked for active content. */
export const IMAGE_TYPES = ["png", "jpeg", "webp", "gif", "svg"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export const actionSchema = z.object({
  name: key,
  service: key,
  /** "write" changes data: only signed-in viewers in groups that may change data can call it, and it's never cached. */
  access: z.enum(["read", "write"]).default("read"),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "PROPFIND", "REPORT"]),
  /** Added to the service's address ("" calls the address itself); "{name}" stands where a path value goes. */
  path: fixedPath,
  pathParams: z.record(z.string().regex(PARAM_NAME), pathParamSchema).default({}),
  query: z.record(paramName, paramSchema).default({}),
  body: z.record(paramName, paramSchema).optional(),
  /** Values that go inside the body's fixed JSON (a string exactly "{name}") or its XML template. */
  inputs: z.record(z.string().regex(PARAM_NAME), inputSchema).default({}),
  bodyFormat: z.enum(["json", "form"]).default("json"),
  /** Instead of `body`: a fixed XML document (XML-RPC, SOAP, WebDAV) with "{name}" where each input goes, escaped. */
  xml: xmlBodySchema.optional(),
  /** Fixed request headers; never credentials or the request's own (xml-request.ts). */
  headers: fixedHeadersSchema.optional(),
  /** The answer's fields kept; everything else is dropped before the widget sees it. */
  fields: z.array(keptFieldPath).max(500),
  /** How long a read's whole answer is shared from the server's cache. */
  cacheSeconds: z.number().int().min(0).max(3600).default(0),
  /** Which items each group or person sees (data-filters.ts). */
  filters: z.array(dataFilterSchema).max(16).optional(),
  /** Where people appear in the answer, so each viewer sees names as their people view says (people-views.ts). */
  people: z.array(peopleSchema).min(1).max(8).optional(),
  /**
   * How the answer is read: JSON; an iCalendar feed ("ics") or RSS/Atom feed ("feed") parsed into items; XML turned
   * into JSON; Prometheus "metrics"; an "image" checked by its bytes; a camera ("media": an MJPEG stream, or single
   * images asked for again and again) the widget gets an address for; or only whether the service answered ("status").
   */
  format: z.enum(["json", "ics", "feed", "xml", "metrics", "image", "media", "status"]).default("json"),
  accept: z.array(z.enum(IMAGE_TYPES)).min(1).max(IMAGE_TYPES.length).optional(),
  /** "xml" only: paths that are always lists, even with one element. */
  lists: z.array(fieldPath).max(100).optional(),
  /** Images and media: the item named in the request must be in the viewer's own answer of a listing action. */
  scope: scopeSchema.optional(),
  /**
   * "media" only: what it is: a "camera" (MJPEG or single images; the default), a "video" file (MP4 or WebM), an
   * "audio" file (MP3, AAC, M4A, FLAC, Ogg, WAV, WebM), "hls" (video or audio), or "live" fragmented MP4 (go2rtc's or
   * Frigate's stream.mp4).
   */
  media: z.enum(["camera", "video", "audio", "hls", "live"]).optional(),
  /** "media" only (cameras): at most this many frames a second reach watchers (default 10). */
  maxFps: z.number().min(0.1).max(30).optional(),
  /** "metrics" only: the metric names kept, or prefixes ending in "*". */
  metrics: z.array(z.string().regex(/^[a-zA-Z_:][a-zA-Z0-9_:]*\*?$/, "Metric names look like node_load1, or node_filesystem_* for a prefix.")).min(1).max(200).optional(),
}).strict();

export type WidgetAction = z.infer<typeof actionSchema>;

/** A read Calomir can call on its own (to test a secret): no values to make up, and an answer it can check. */
export function isRunnableAction(action: WidgetAction): boolean {
  const bodyFixed = Object.values(action.body ?? {}).every((spec) => spec.type === "fixed" || spec.type === "json") && Object.keys(action.inputs).length === 0;
  return action.access === "read" && Object.keys(action.pathParams).length === 0 && bodyFixed && action.format !== "image" && action.format !== "media" && action.format !== "status";
}

/** Where a request's values sit, as an issue names them. */
function valuesOf(action: WidgetAction): { readonly query: [string, z.infer<typeof paramSchema>][]; readonly body: [string, z.infer<typeof paramSchema>][] } {
  return { query: Object.entries(action.query), body: [...Object.entries(action.body ?? {}), ...Object.entries(action.inputs)] };
}

/** One action's problems, as sentences. `credentialHeaders` are the headers its service's secret travels in. */
export function actionIssues(action: WidgetAction, credentialHeaders: readonly string[], keyQuery: string | undefined): string[] {
  const issues: string[] = [];
  const issue = (text: string): void => { issues.push(`Action "${action.name}" ${text}`); };
  const { query, body } = valuesOf(action);

  // What the method allows.
  if (action.access === "read" && !["GET", "POST", "PROPFIND", "REPORT"].includes(action.method)) {
    issue(`is a read, so it must be a GET, a POST (JSON-RPC, XML-RPC) or a WebDAV PROPFIND or REPORT.`);
  }
  const open = body.filter(([, spec]) => isOpenValue(spec)).map(([name]) => name);
  if (action.access === "read" && action.method === "POST" && open.length > 0) {
    issue(`is a read by POST, but the widget writes ${open.map((name) => `"${name}"`).join(", ")} into its body as it likes, so Calomir can't tell it changes nothing: make it a write.`);
  }
  if ((action.method === "PROPFIND" || action.method === "REPORT") && (action.access !== "read" || action.xml === undefined)) {
    issue(`is a ${action.method}, so it must be a read with an XML body.`);
  }
  if (action.method === "GET" && (action.body !== undefined || action.xml !== undefined)) {
    issue("is a GET, so it can't have a body.");
  }
  if (action.access === "write" && action.cacheSeconds > 0) {
    issue("is a write, so it can't be cached.");
  }

  // The path's values.
  const placeholders = [...action.path.matchAll(PATH_PLACEHOLDER)].map((match) => match[1] ?? "");
  for (const name of placeholders) {
    if (!Object.hasOwn(action.pathParams, name)) {
      issue(`uses {${name}} in its path, which isn't in its pathParams.`);
    } else if (action.pathParams[name]?.type === "path" && !new RegExp(`(^|/)\\{${name}\\}(/|$)`).test(action.path)) {
      issue(`fills {${name}} with a relative path, so it must stand alone between "/"s.`);
    }
  }
  for (const name of Object.keys(action.pathParams).filter((one) => !placeholders.includes(one))) {
    issue(`declares path value "${name}", which its path doesn't use.`);
  }
  if (new Set(placeholders).size !== placeholders.length) {
    issue("uses a path value twice.");
  }

  // Where each kind of value can go.
  if (query.some(([, spec]) => spec.type === "json" || spec.type === "object")) {
    issue("has JSON in its query: JSON values only go in a JSON body.");
  }
  for (const [name, spec] of query) {
    if (spec.type === "keys" && typeof spec.each !== "string") {
      issue(`makes query parameters of "${name}", so their value ("each") must be text.`);
    }
    if (name === keyQuery) {
      issue(`has a query parameter named like its service's key ("${name}").`);
    }
  }
  if (action.bodyFormat === "form" && body.some(([, spec]) => spec.type === "json" || spec.type === "object" || spec.type === "keys")) {
    issue("sends a form, which can't hold JSON, objects or keys.");
  }
  if (action.xml !== undefined && Object.values(action.inputs).some((spec) => spec.type === "object" || spec.type === "keys")) {
    issue("sends XML, which can't hold objects or keys.");
  }

  // Inputs: each used where the body's fixed JSON or XML says, and only there.
  const used = Object.values(action.body ?? {}).flatMap((spec) => (spec.type === "json" ? placeholdersIn(spec.value) : []));
  for (const name of used.filter((one) => !Object.hasOwn(action.inputs, one))) {
    issue(`uses "{${name}}" in its body, which isn't one of its inputs.`);
  }
  for (const name of Object.keys(action.inputs)) {
    if (!used.includes(name) && action.xml === undefined) {
      issue(`declares input "${name}", which its body doesn't use.`);
    }
    if (Object.hasOwn(action.body ?? {}, name)) {
      issue(`has a body field and an input both named "${name}".`);
    }
  }

  // The answer.
  if ((action.format === "ics" || action.format === "feed" || action.format === "metrics") && (action.access !== "read" || action.method !== "GET")) {
    issue("reads a feed or page, so it must be a GET read.");
  }
  if ((action.format === "image" || action.format === "media" || action.format === "status") && (action.access !== "read" || action.method !== "GET" || action.fields.length > 0 || action.filters !== undefined || action.people !== undefined)) {
    issue(`returns ${action.format === "image" ? "an image" : action.format === "media" ? "a camera" : "a status"}, so it must be a GET read with no fields, data filters or people.`);
  }
  if (action.maxFps !== undefined && (action.format !== "media" || (action.media ?? "camera") !== "camera")) {
    issue("sets maxFps, but it isn't a camera (format \"media\").");
  }
  if (action.media !== undefined && action.format !== "media") {
    issue("says what media it is, but it isn't media (format \"media\").");
  }
  if (action.accept !== undefined && action.format !== "image") {
    issue("lists image types, but it doesn't return an image.");
  }
  if (action.lists !== undefined && action.format !== "xml") {
    issue("lists paths that are always lists, which only XML answers need.");
  }
  if ((action.metrics !== undefined) !== (action.format === "metrics")) {
    issue(action.format === "metrics" ? "reads metrics, so it must name the ones it keeps." : "names metrics, but it doesn't read them.");
  }
  if ((action.filters ?? []).some((filter) => "fromItems" in filter.options) && !isRunnableAction(action)) {
    issue("takes filter choices from its own items, so it must be a read that needs no values.");
  }
  return [...issues, ...xmlRequestIssues(action, credentialHeaders)];
}
