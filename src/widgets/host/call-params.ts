/**
 * Purpose: Turns a widget's requested parameters into the query string or JSON body its action declares.
 * Responsibilities: Refuse undeclared parameters and ones the widget may not set (fixed), check each value's type,
 *                   and add fixed values.
 * Public APIs: buildQuery, buildBody
 * Dependencies: ../../errors/app-errors, ./widget-manifest
 * Notes: Pure functions. Values come from an untrusted widget, so every one is checked against the manifest.
 */
import { InvalidInputError } from "../../errors/app-errors.js";
import type { ParamSpec, WidgetAction } from "./widget-manifest.js";

const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

function checked(action: string, name: string, spec: ParamSpec, value: unknown): string | number | boolean {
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
    case "fixed":
      return spec.value;
  }
  throw new InvalidInputError(`"${name}" has the wrong type or value for "${action}".`);
}

function values(action: string, specs: Readonly<Record<string, ParamSpec>>, input: Readonly<Record<string, unknown>>): Map<string, string | number | boolean> {
  for (const name of Object.keys(input)) {
    const spec = specs[name];
    if (spec === undefined || spec.type === "fixed") {
      throw new InvalidInputError(`"${name}" isn't a parameter of "${action}".`);
    }
  }
  const result = new Map<string, string | number | boolean>();
  for (const [name, spec] of Object.entries(specs)) {
    const value = input[name];
    if (spec.type === "fixed" || value !== undefined) {
      result.set(name, checked(action, name, spec, value));
    }
  }
  return result;
}

export function buildQuery(action: WidgetAction, input: Readonly<Record<string, unknown>>): URLSearchParams {
  const query = new URLSearchParams();
  for (const [name, value] of values(action.name, action.query, input)) {
    query.set(name, String(value));
  }
  return query;
}

export function buildBody(action: WidgetAction, input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(values(action.name, action.body ?? {}, input));
}
