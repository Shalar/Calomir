/**
 * Purpose: The values a widget passes to an action: the types a manifest declares for them, and turning what the
 *          widget passes into the request's path, query and body.
 * Responsibilities: The schemas of value types (query and body parameters, inputs inside fixed JSON or XML, path
 *                   values); which types let the widget write whatever it likes (isOpenValue); checking each value
 *                   against its type; building the path (encoded per segment), query, body and XML from them.
 * Public APIs: paramSchema, inputSchema, pathParamSchema, ParamSpec, PathParamSpec, INPUT_PLACEHOLDER, PATH_PLACEHOLDER,
 *              placeholdersIn, isOpenValue, buildPath, buildQuery, buildBody, buildXml
 * Dependencies: zod, ../../errors/app-errors, ./widget-manifest (types only), ./xml-request
 * Notes: Values come from untrusted widget code: each is checked against its declared type and encoded for where it
 *        goes. A path value never leaves its segment (or, for a relative `path`, the folder it's under): no "." or
 *        ".." segment, and none of the characters encoding can't make safe on every server ("\", "%", ";", control
 *        characters), before or after Unicode normalization. Undeclared values, inherited names included, are refused.
 */
import { z } from "zod";
import { InvalidInputError } from "../../errors/app-errors.js";
import type { WidgetAction } from "./widget-manifest.js";
import { buildXmlBody } from "./xml-request.js";

const maxLength = (max: number, fallback: number): z.ZodDefault<z.ZodNumber> => z.number().int().min(1).max(max).default(fallback);

/** The types of value an action takes in its query, its body, or its inputs. */
export const paramSchema = z.discriminatedUnion("type", [
  /** An ISO 8601 instant, such as a calendar range's start. */
  z.object({ type: z.literal("datetime") }).strict(),
  z.object({ type: z.literal("boolean") }).strict(),
  z.object({ type: z.literal("integer"), min: z.number().int(), max: z.number().int() }).strict(),
  /** A number with decimals (a temperature, a coordinate). */
  z.object({ type: z.literal("number"), min: z.number(), max: z.number() }).strict(),
  z.object({ type: z.literal("enum"), values: z.array(z.string().min(1).max(200)).min(1).max(500) }).strict(),
  /** An id: letters, digits, "-" and "_" (a torrent hash, an item id), or a whole number. */
  z.object({ type: z.literal("id"), maxLength: maxLength(256, 64) }).strict(),
  /** Several ids (selected torrents): a JSON list in a JSON body; joined with `join` elsewhere (qBittorrent's "|"). */
  z.object({ type: z.literal("ids"), maxLength: maxLength(256, 64), max: maxLength(1000, 100), join: z.string().min(1).max(3).default(",") }).strict(),
  /** Free text (a search term, a G-code line): no control characters or line breaks. */
  z.object({ type: z.literal("text"), maxLength: maxLength(10_000, 200) }).strict(),
  /** Several pieces of free text, each like `text`: a JSON list in a JSON body; joined with `join` elsewhere. */
  z.object({ type: z.literal("names"), maxLength: maxLength(500, 200), max: maxLength(1000, 100), join: z.string().min(1).max(3).default(",") }).strict(),
  /**
   * Names the widget chooses that become keys, each with the fixed value `each`: in a query, one parameter per name
   * (Moonraker's `?extruder=temperature&temperature_sensor+chamber=temperature`); in a JSON body, an object
   * (`{ "extruder": ["temperature"] }`). The parameter's own name only identifies it to the widget.
   */
  z.object({ type: z.literal("keys"), maxLength: maxLength(500, 200), max: maxLength(1000, 100), each: z.unknown().default("") }).strict(),
  /** A JSON object the widget builds, at most `maxLength` characters as JSON and 20 levels deep. JSON bodies only. */
  z.object({ type: z.literal("object"), maxLength: maxLength(64_000, 4000) }).strict(),
  /** Always sent with this value; the widget can't change it. */
  z.object({ type: z.literal("fixed"), value: z.string().max(4000) }).strict(),
  /** JSON bodies only: always sent with this JSON value (a JSON-RPC method's params), "{name}" strings standing for inputs. */
  z.object({ type: z.literal("json"), value: z.unknown() }).strict()
    .refine((spec) => (JSON.stringify(spec.value) as string | undefined ?? "x".repeat(64_001)).length <= 64_000, "A fixed JSON value must be JSON, at most 64,000 characters."),
]);

export type ParamSpec = z.infer<typeof paramSchema>;

/** An input: a value the widget passes into the body's fixed JSON or XML (not a fixed one). */
export const inputSchema = paramSchema.refine((spec) => spec.type !== "fixed" && spec.type !== "json", "An input is a value the widget passes: not fixed or json.");

/** The types of value that go in a path, each where a "{name}" placeholder stands. */
export const pathParamSchema = z.discriminatedUnion("type", [
  /** An id: letters, digits, "-" and "_", or a whole number. */
  z.object({ type: z.literal("id"), maxLength: maxLength(256, 64) }).strict(),
  /** Any name, kept inside its segment ("Benchy 0.2mm PLA.gcode", "abc123.jpg"). */
  z.object({ type: z.literal("name"), maxLength: maxLength(500, 200) }).strict(),
  /** Names joined by "/" (a file in a sub-folder): reaches anything below the fixed part of the path before it. */
  z.object({ type: z.literal("path"), maxLength: maxLength(1000, 500) }).strict(),
]);

export type PathParamSpec = z.infer<typeof pathParamSchema>;

/** "{name}" in a path: where a path value goes. */
export const PATH_PLACEHOLDER = /\{([a-zA-Z][a-zA-Z0-9]{0,39})\}/g;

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

/** Whether a type lets the widget write whatever it likes (free text, names, JSON), rather than pick within bounds. */
export function isOpenValue(spec: ParamSpec): boolean {
  return spec.type === "text" || spec.type === "names" || spec.type === "keys" || spec.type === "object";
}

/** Control characters (C0, DEL, C1) and Unicode line and paragraph separators. */
function hasControl(text: string): boolean {
  return Array.from(text).some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;
  });
}

const ID = /^[A-Za-z0-9_-]+$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

const isId = (value: unknown, max: number): boolean => (typeof value === "string" && value.length <= max && ID.test(value)) || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.length >= 1 && value.length <= max && !hasControl(value);
const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

/** Whether a value is plain JSON: finite numbers, keys without control characters, at most 20 levels deep. */
function isPlainJson(value: unknown, depth = 0): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return true;
  }
  if (typeof value === "number") {
    return Number.isFinite(value);
  }
  if (depth >= 20) {
    return false;
  }
  if (Array.isArray(value)) {
    return value.every((item) => isPlainJson(item, depth + 1));
  }
  return isPlainObject(value) && Object.entries(value).every(([key, inner]) => !hasControl(key) && isPlainJson(inner, depth + 1));
}

/** The value, if it fits its type; otherwise refused. */
function checked(action: string, name: string, spec: ParamSpec, value: unknown): unknown {
  const fits = ((): boolean => {
    switch (spec.type) {
      case "datetime":
        return typeof value === "string" && ISO_DATETIME.test(value) && !Number.isNaN(Date.parse(value));
      case "boolean":
        return typeof value === "boolean";
      case "integer":
        return typeof value === "number" && Number.isInteger(value) && value >= spec.min && value <= spec.max;
      case "number":
        return typeof value === "number" && Number.isFinite(value) && value >= spec.min && value <= spec.max;
      case "enum":
        return typeof value === "string" && spec.values.includes(value);
      case "id":
        return isId(value, spec.maxLength);
      case "ids":
        return Array.isArray(value) && value.length >= 1 && value.length <= spec.max && value.every((one) => isId(one, spec.maxLength));
      case "text":
        return isText(value, spec.maxLength);
      case "names":
      case "keys":
        return Array.isArray(value) && value.length >= 1 && value.length <= spec.max && value.every((one) => isText(one, spec.maxLength) && one !== "__proto__")
          && new Set(value).size === value.length;
      case "object":
        return isPlainObject(value) && isPlainJson(value) && (JSON.stringify(value)).length <= spec.maxLength;
      case "fixed":
      case "json":
        return true;
    }
  })();
  if (!fits) {
    throw new InvalidInputError(`"${name}" has the wrong type or value for "${action}".`);
  }
  return spec.type === "fixed" || spec.type === "json" ? spec.value : value;
}

/** The declared values, checked: fixed ones always, others when the widget passed them. Undeclared ones are refused. */
function values(action: string, specs: Readonly<Record<string, ParamSpec>>, input: Readonly<Record<string, unknown>>): Map<string, unknown> {
  for (const name of Object.keys(input)) {
    const spec = Object.hasOwn(specs, name) ? specs[name] : undefined;
    if (spec === undefined || spec.type === "fixed" || spec.type === "json") {
      throw new InvalidInputError(`"${name}" isn't a parameter of "${action}".`);
    }
  }
  const result = new Map<string, unknown>();
  for (const [name, spec] of Object.entries(specs)) {
    const value = Object.hasOwn(input, name) ? input[name] : undefined;
    if (spec.type === "fixed" || spec.type === "json" || value !== undefined) {
      result.set(name, checked(action, name, spec, value));
    }
  }
  return result;
}

/** A value as text (a query, a form, XML): lists joined as their type says, other non-strings as JSON. */
function asText(spec: ParamSpec | undefined, value: unknown): string {
  if ((spec?.type === "ids" || spec?.type === "names") && Array.isArray(value)) {
    return value.map(String).join(spec.join);
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** A value for a JSON body: `keys` become an object of their names; everything else as it is. */
function asJson(spec: ParamSpec | undefined, value: unknown): unknown {
  if (spec?.type === "keys" && Array.isArray(value)) {
    return plainObject(value.map((key) => [String(key), spec.each]));
  }
  return value;
}

/** An object of these entries, each a plain property (so "__proto__" is only a name). */
function plainObject(entries: readonly (readonly [string, unknown])[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    Object.defineProperty(result, key, { value, enumerable: true, writable: true, configurable: true });
  }
  return result;
}

export function buildQuery(action: WidgetAction, input: Readonly<Record<string, unknown>>): URLSearchParams {
  const query = new URLSearchParams();
  for (const [name, value] of values(action.name, action.query, input)) {
    const spec = action.query[name];
    if (spec?.type === "keys" && Array.isArray(value)) {
      // Each name is a parameter of its own; it can't stand in for one the manifest declares.
      for (const key of value.map(String)) {
        if (Object.hasOwn(action.query, key)) {
          throw new InvalidInputError(`"${key}" is a parameter of "${action.name}" already, so it can't be one of "${name}".`);
        }
        query.set(key, asText(undefined, spec.each));
      }
    } else {
      query.set(name, asText(spec, value));
    }
  }
  return query;
}

/** A copy of a fixed JSON value with each "{name}" string replaced by that input's value. */
function filled(value: unknown, inputs: ReadonlyMap<string, unknown>): unknown {
  if (typeof value === "string") {
    const name = INPUT_PLACEHOLDER.exec(value)?.[1];
    return name !== undefined && inputs.has(name) ? inputs.get(name) : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => filled(item, inputs));
  }
  if (typeof value === "object" && value !== null) {
    return plainObject(Object.entries(value).map(([key, inner]) => [key, filled(inner, inputs)]));
  }
  return value;
}

/** The action's inputs from what the widget passed, each required and checked, as they go into JSON. */
function inputsOf(action: WidgetAction, input: Readonly<Record<string, unknown>>): Map<string, unknown> {
  const inputs = new Map<string, unknown>();
  for (const [name, spec] of Object.entries(action.inputs)) {
    const value = Object.hasOwn(input, name) ? input[name] : undefined;
    if (value === undefined) {
      throw new InvalidInputError(`"${name}" is needed for "${action.name}".`);
    }
    inputs.set(name, asJson(spec, checked(action.name, name, spec, value)));
  }
  return inputs;
}

/** The body: its declared fields (as text for a form), with the inputs put where its fixed JSON names them. */
export function buildBody(action: WidgetAction, input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const own = Object.fromEntries(Object.entries(input).filter(([name]) => !Object.hasOwn(action.inputs, name)));
  const inputs = inputsOf(action, input);
  const body = action.body ?? {};
  return plainObject([...values(action.name, body, own)].map(([name, value]) => {
    const spec = body[name];
    return [name, spec?.type === "json" ? filled(value, inputs) : action.bodyFormat === "form" ? asText(spec, value) : asJson(spec, value)];
  }));
}

/** The action's XML body, if it has one: its template with the inputs filled in as text, escaped. */
export function buildXml(action: WidgetAction, input: Readonly<Record<string, unknown>>): { readonly text: string; readonly contentType: string } | undefined {
  if (action.xml === undefined) {
    return undefined;
  }
  for (const name of Object.keys(input).filter((one) => !Object.hasOwn(action.inputs, one))) {
    throw new InvalidInputError(`"${name}" isn't a parameter of "${action.name}".`);
  }
  const join = (name: string): string => {
    const spec = action.inputs[name];
    return spec?.type === "ids" || spec?.type === "names" ? spec.join : ",";
  };
  return { text: buildXmlBody(action.xml, inputsOf(action, input), join), contentType: action.xml.contentType };
}

/** Characters a path value never holds: ones encoding can't make safe on every server and proxy. */
const PATH_UNSAFE = /[/\\%;]/;

/** Whether `segment` can be one encoded path segment, also as a server that normalizes Unicode would read it. */
function isSafeSegment(segment: string): boolean {
  return [segment, segment.normalize("NFKC")].every((form) => form !== "" && form !== "." && form !== ".." && !PATH_UNSAFE.test(form) && !hasControl(form));
}

/** One path value, encoded: an id as it is, a name as one segment, a relative path as several. */
function pathValue(action: WidgetAction, name: string, input: Readonly<Record<string, unknown>>): string {
  const spec = Object.hasOwn(action.pathParams, name) ? action.pathParams[name] : undefined;
  const raw = Object.hasOwn(input, name) ? input[name] : undefined;
  const value = typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0 ? String(raw) : raw;
  if (spec === undefined || typeof value !== "string" || value.length > spec.maxLength) {
    throw new InvalidInputError(`"${name}" is needed for "${action.name}", at most ${String(spec?.maxLength ?? 0)} characters.`);
  }
  if (spec.type === "id") {
    if (!ID.test(value)) {
      throw new InvalidInputError(`"${name}" must be an id (letters, digits, "-" and "_") for "${action.name}".`);
    }
    return value;
  }
  const segments = spec.type === "path" ? value.split("/") : [value];
  if (!segments.every(isSafeSegment)) {
    throw new InvalidInputError(`"${name}" can't be used in "${action.name}"'s path: no empty, "." or ".." parts, and no ${spec.type === "name" ? "\"/\", " : ""}"\\", "%", ";" or control characters.`);
  }
  return segments.map((segment) => encodeURIComponent(segment)).join("/");
}

/** The action's path with each "{name}" filled from `input`; every declared one is required. */
export function buildPath(action: WidgetAction, input: Readonly<Record<string, unknown>>): string {
  for (const name of Object.keys(input).filter((one) => !Object.hasOwn(action.pathParams, one))) {
    throw new InvalidInputError(`"${name}" isn't a path parameter of "${action.name}".`);
  }
  const path = action.path.replace(PATH_PLACEHOLDER, (_whole, name: string) => pathValue(action, name, input));
  // Values can sit inside a segment ("{a}{b}"), so the result is checked as a whole too.
  if (path.split("/").some((segment) => segment === "." || segment === "..")) {
    throw new InvalidInputError(`The values given make a "." or ".." segment in "${action.name}"'s path.`);
  }
  return path;
}
