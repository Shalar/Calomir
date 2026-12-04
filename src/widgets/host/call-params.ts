/**
 * Purpose: Turns a widget's requested parameters into the path, query string or JSON body its action declares.
 * Responsibilities: Refuse undeclared parameters and ones the widget may not set (fixed and JSON values), check
 *                   each value's type, and add fixed values.
 * Public APIs: buildPath, buildQuery, buildBody
 * Dependencies: ../../errors/app-errors, ./widget-manifest
 * Notes: Pure functions. Values come from an untrusted widget, so every one is checked against the manifest.
 */
import { InvalidInputError } from "../../errors/app-errors.js";
import { PATH_PLACEHOLDER, type ParamSpec, type WidgetAction } from "./widget-manifest.js";

/** An id a path may carry: nothing that could change which endpoint the path reaches. */
const PATH_ID = /^[A-Za-z0-9_-]+$/;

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

export function buildQuery(action: WidgetAction, input: Readonly<Record<string, unknown>>): URLSearchParams {
  const query = new URLSearchParams();
  for (const [name, value] of values(action.name, action.query, input)) {
    query.set(name, typeof value === "string" ? value : JSON.stringify(value));
  }
  return query;
}

export function buildBody(action: WidgetAction, input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(values(action.name, action.body ?? {}, input));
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
    if (spec === undefined || typeof text !== "string" || text.length > spec.maxLength || !PATH_ID.test(text)) {
      throw new InvalidInputError(`"${name}" must be an id (letters, digits, "-" and "_") for "${action.name}".`);
    }
    return text;
  });
}
