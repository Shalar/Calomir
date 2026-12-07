/**
 * Purpose: Turns a widget's requested parameters into the path, query string or JSON body its action declares.
 * Responsibilities: Refuse undeclared parameters and ones the widget may not set (fixed and JSON values), check
 *                   each value's type (ids lists too), add fixed values, and put an action's inputs where its fixed
 *                   JSON body names them, or into its XML body (escaped).
 * Public APIs: buildPath, buildQuery, buildBody, buildXml
 * Dependencies: ../../errors/app-errors, ./widget-manifest, ./xml-request
 * Notes: Pure functions. Values come from an untrusted widget, so every one is checked against the manifest.
 */
import { InvalidInputError } from "../../errors/app-errors.js";
import { INPUT_PLACEHOLDER, PATH_PLACEHOLDER, type ParamSpec, type WidgetAction } from "./widget-manifest.js";
import { buildXmlBody } from "./xml-request.js";

/** An id a path may carry: nothing that could change which endpoint the path reaches. */
const PATH_ID = /^[A-Za-z0-9_-]+$/;
/** A file name a path may carry: id-like parts joined by single dots ("w300", "abc123.jpg"); never "." or "..". */
const PATH_FILE = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/;

/** Control characters (C0, DEL, C1) and Unicode line and paragraph separators: never in free text. */
function isControl(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;
}

const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

function checked(action: string, name: string, spec: ParamSpec, value: unknown): unknown {
  switch (spec.type) {
    case "datetime":
      if (typeof value === "string" && ISO_DATETIME.test(value) && !Number.isNaN(Date.parse(value))) {
        return value;
      }
      break;
    case "boolean":
      if (typeof value === "boolean") {
        return value;
      }
      break;
    case "integer":
      if (typeof value === "number" && Number.isInteger(value) && value >= spec.min && value <= spec.max) {
        return value;
      }
      break;
    case "enum":
      if (typeof value === "string" && spec.values.includes(value)) {
        return value;
      }
      break;
    case "id":
      if ((typeof value === "string" && value.length <= spec.maxLength && PATH_ID.test(value)) || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)) {
        return value;
      }
      break;
    case "text":
      if (typeof value === "string" && value.length >= 1 && value.length <= spec.maxLength && !Array.from(value).some(isControl)) {
        return value;
      }
      break;
    case "ids":
      if (Array.isArray(value) && value.length >= 1 && value.length <= spec.max
        && value.every((one) => (typeof one === "string" && one.length <= spec.maxLength && PATH_ID.test(one)) || (typeof one === "number" && Number.isSafeInteger(one) && one >= 0))) {
        return value;
      }
      break;
    case "fixed":
    case "json":
      return spec.value;
  }
  throw new InvalidInputError(`"${name}" has the wrong type or value for "${action}".`);
}

function values(action: string, specs: Readonly<Record<string, ParamSpec>>, input: Readonly<Record<string, unknown>>): Map<string, unknown> {
  for (const name of Object.keys(input)) {
    const spec = specs[name];
    if (spec === undefined || spec.type === "fixed" || spec.type === "json") {
      throw new InvalidInputError(`"${name}" isn't a parameter of "${action}".`);
    }
  }
  const result = new Map<string, unknown>();
  for (const [name, spec] of Object.entries(specs)) {
    const value = input[name];
    if (spec.type === "fixed" || spec.type === "json" || value !== undefined) {
      result.set(name, checked(action, name, spec, value));
    }
  }
  return result;
}

/** A value as text, for a query or a form: ids joined as the spec says, other non-strings as JSON. */
function asText(spec: ParamSpec | undefined, value: unknown): string {
  if (spec?.type === "ids" && Array.isArray(value)) {
    return value.map(String).join(spec.join);
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function buildQuery(action: WidgetAction, input: Readonly<Record<string, unknown>>): URLSearchParams {
  const query = new URLSearchParams();
  for (const [name, value] of values(action.name, action.query, input)) {
    query.set(name, asText(action.query[name], value));
  }
  return query;
}

/** A copy of a fixed JSON value with each "{name}" string replaced by that input's checked value. */
function filled(value: unknown, inputs: ReadonlyMap<string, unknown>): unknown {
  if (typeof value === "string") {
    const name = INPUT_PLACEHOLDER.exec(value)?.[1];
    return name !== undefined && inputs.has(name) ? inputs.get(name) : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => filled(item, inputs));
  }
  if (typeof value === "object" && value !== null) {
    const copy: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      Object.defineProperty(copy, key, { value: filled(inner, inputs), enumerable: true, writable: true, configurable: true });
    }
    return copy;
  }
  return value;
}

/**
 * The body: its declared fields (ids joined for a form), with the action's inputs (passed alongside them, all
 * required) put where its fixed JSON names them.
 */
/** The action's inputs from what the widget passed, each required and checked. */
function inputsOf(action: WidgetAction, input: Readonly<Record<string, unknown>>): Map<string, unknown> {
  const inputs = new Map<string, unknown>();
  for (const [name, spec] of Object.entries(action.inputs)) {
    if (input[name] === undefined) {
      throw new InvalidInputError(`"${name}" is needed for "${action.name}".`);
    }
    inputs.set(name, checked(action.name, name, spec, input[name]));
  }
  return inputs;
}

/** The action's XML body, if it has one: its template with the inputs filled in, escaped. Nothing else is taken. */
export function buildXml(action: WidgetAction, input: Readonly<Record<string, unknown>>): { readonly text: string; readonly contentType: string } | undefined {
  if (action.xml === undefined) {
    return undefined;
  }
  for (const name of Object.keys(input)) {
    if (!(name in action.inputs)) {
      throw new InvalidInputError(`"${name}" isn't a parameter of "${action.name}".`);
    }
  }
  const join = (name: string): string => {
    const spec = action.inputs[name];
    return spec?.type === "ids" ? spec.join : ",";
  };
  return { text: buildXmlBody(action.xml, inputsOf(action, input), join), contentType: action.xml.contentType };
}

export function buildBody(action: WidgetAction, input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const own = Object.fromEntries(Object.entries(input).filter(([name]) => !(name in action.inputs)));
  const inputs = inputsOf(action, input);
  const body = action.body ?? {};
  const result: Record<string, unknown> = {};
  for (const [name, value] of values(action.name, body, own)) {
    const spec = body[name];
    result[name] = spec?.type === "json" ? filled(value, inputs) : action.bodyFormat === "form" ? asText(spec, value) : value;
  }
  return result;
}

/** The action's path with each `{name}` filled from `input`; every declared one is required and must be a plain id. */
export function buildPath(action: WidgetAction, input: Readonly<Record<string, unknown>>): string {
  for (const name of Object.keys(input)) {
    if (!(name in action.pathParams)) {
      throw new InvalidInputError(`"${name}" isn't a path parameter of "${action.name}".`);
    }
  }
  return action.path.replace(PATH_PLACEHOLDER, (_whole, name: string) => {
    const spec = action.pathParams[name];
    const value = input[name];
    const text = typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? String(value) : value;
    if (spec === undefined || typeof text !== "string" || text.length > spec.maxLength || !(spec.type === "file" ? PATH_FILE : PATH_ID).test(text)) {
      throw new InvalidInputError(spec?.type === "file" ? `"${name}" must be a file name (letters, digits, "-", "_" and single dots) for "${action.name}".` : `"${name}" must be an id (letters, digits, "-" and "_") for "${action.name}".`);
    }
    return text;
  });
}
