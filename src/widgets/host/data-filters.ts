/**
 * Purpose: Data filters: which of a widget's items each group or person sees, applied by Calomir on every read.
 * Responsibilities: The manifest's `filters` on a read action (several per action: categories, states, libraries,
 *                   tags…) and their cross-checks; where an answer's items are (a list, or a map whose values are the
 *                   items) and an item's value(s); the choices an admin picks from (another action's list, map or plain
 *                   values, the values found in the action's own items, or a fixed list); the rule names; and applying
 *                   the rules: an item shows when, for one of the viewer's rule sets (a group's, or their own), every
 *                   filter of the action allows it.
 * Public APIs: dataFilterSchema, DataFilter, filterIssues, valueScope, unsetScope, allScope, sectionOf, sectionKey,
 *              filterOptions, FilterOption, applyDataFilters, itemsIn, valuesOf, valueAt, MAX_VALUE_LENGTH
 * Dependencies: zod
 * Notes: Fails closed: an answer without its items, or an item whose value can't be read, shows nothing; a rule set
 *        with no choice in one of an action's filters sees nothing from it. Rules are per service entry and filter
 *        name ("<entry>:<filter>:<value>", "<entry>:<filter>~none", "<entry>:<filter>~all"), so actions of one service
 *        that declare the same filter share its rules. Each rule set is judged on its own: a group allowed category A
 *        and another allowed state B don't add up to A-and-B for someone in both.
 */
import { z } from "zod";

const key = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, "Use camelCase letters and digits, starting with a letter.");
const label = z.string().trim().min(1).max(80);
const fieldPath = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z][A-Za-z0-9_-]*)*$/, "Field paths look like series.title.");

/** The longest value a rule can name (rules are stored in 160 characters with the entry and filter names). */
export const MAX_VALUE_LENGTH = 80;

/** Where a filter's choices come from. */
const optionsSchema = z.union([
  /** Another read action of the same service: a list (of objects or plain values) or a map, at `items`. */
  z.object({ action: key, items: fieldPath.optional(), id: fieldPath.optional(), label: fieldPath.optional() }).strict(),
  /** The values found in the action's own items (a service with no list of its own, such as Transmission's labels). */
  z.object({ fromItems: z.literal(true) }).strict(),
  /** A fixed list (states, yes/no: "true" and "false"). */
  z.object({ fixed: z.array(z.object({ value: z.string().min(1).max(MAX_VALUE_LENGTH), label }).strict()).min(1).max(50) }).strict(),
]);

export const dataFilterSchema = z.object({
  /** Names the filter in rules; unique per action. Actions of one service with the same filter share its rules. */
  name: key.refine((name) => name !== "people", "\"people\" is taken by people views; give the filter another name."),
  /** The filter's name in Data filters ("Categories"). */
  label,
  /** Where the items are in the answer (a list, or a map whose values are the items); the answer itself when absent. */
  items: fieldPath.optional(),
  /** The item's value(s) the filter looks at: one value (text, number, true/false), or a list of them. */
  value: fieldPath,
  options: optionsSchema,
  /** Offer a choice for items with no value (null, "" or an empty list). */
  unset: z.boolean().default(false),
}).strict();

export type DataFilter = z.infer<typeof dataFilterSchema>;
type Value = string | number | boolean;

export function valueScope(entryId: string, filter: string, value: Value): string {
  return `${entryId}:${filter}:${String(value)}`;
}

export function unsetScope(entryId: string, filter: string): string {
  return `${entryId}:${filter}~none`;
}

export function allScope(entryId: string, filter: string): string {
  return `${entryId}:${filter}~all`;
}

export function sectionKey(entryId: string, filter: string): string {
  return `${entryId}:${filter}`;
}

/** The service entry and filter (or "people") a rule belongs to ("<entry>:<filter>"), or undefined for a malformed rule. */
export function sectionOf(scope: string): string | undefined {
  const match = /^([^:~]+):([a-z][a-zA-Z0-9]{0,39})(?::.|~[a-z]+$)/.exec(scope);
  return match === null ? undefined : sectionKey(match[1] ?? "", match[2] ?? "");
}

export function valueAt(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const segment of path.split(".")) {
    if (typeof current !== "object" || current === null || Array.isArray(current) || !Object.hasOwn(current, segment)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

type Located = { readonly kind: "list"; readonly items: readonly unknown[] } | { readonly kind: "map"; readonly entries: readonly (readonly [string, unknown])[] };

/** The items at `path`: a list, or a map's entries; undefined when there's neither. */
export function itemsIn(data: unknown, path: string | undefined): Located | undefined {
  const found = path === undefined ? data : valueAt(data, path);
  if (Array.isArray(found)) {
    return { kind: "list", items: found };
  }
  if (typeof found === "object" && found !== null) {
    return { kind: "map", entries: Object.entries(found) };
  }
  return undefined;
}

function plainObject(entries: readonly (readonly [string, unknown])[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [name, inner] of entries) {
    // defineProperty, so a key named __proto__ stays a plain key.
    Object.defineProperty(result, name, { value: inner, enumerable: true, writable: true, configurable: true });
  }
  return result;
}

/** A copy of `data` with the value at `path` replaced (the objects on the way are copied, not changed). */
function replaced(data: unknown, path: readonly string[], value: unknown): unknown {
  const [segment, ...rest] = path;
  if (segment === undefined) {
    return value;
  }
  const copy = plainObject(typeof data === "object" && data !== null && !Array.isArray(data) ? Object.entries(data) : []);
  Object.defineProperty(copy, segment, { value: replaced(copy[segment], rest, value), enumerable: true, writable: true, configurable: true });
  return copy;
}

const isValue = (value: unknown): value is Value => typeof value === "string" || typeof value === "number" || typeof value === "boolean";

/** An item's values: a list as it is, one value as a list of one, null or "" as none; undefined if unreadable. */
export function valuesOf(item: unknown, path: string): readonly Value[] | undefined {
  const value = valueAt(item, path);
  if (Array.isArray(value)) {
    return value.every(isValue) ? value.filter((one) => one !== "") : undefined;
  }
  if (value === null || value === "") {
    return [];
  }
  return isValue(value) ? [value] : undefined;
}

function allows(filter: DataFilter, entryId: string, grants: ReadonlySet<string>, item: unknown): boolean {
  if (grants.has(allScope(entryId, filter.name))) {
    return true;
  }
  const values = valuesOf(item, filter.value);
  if (values === undefined) {
    return false;
  }
  if (values.length === 0) {
    return filter.unset && grants.has(unsetScope(entryId, filter.name));
  }
  return values.some((value) => grants.has(valueScope(entryId, filter.name, value)));
}

/**
 * Keeps the items the viewer may see: those that every filter allows under one of the viewer's rule sets. The answer
 * keeps its shape (a map stays a map with only the kept keys). Fails closed: no items where they should be, none shown.
 */
export function applyDataFilters(filters: readonly DataFilter[], data: unknown, entryId: string, grants: readonly ReadonlySet<string>[]): unknown {
  const first = filters[0];
  if (first === undefined) {
    return data;
  }
  const visible = (item: unknown): boolean => grants.some((set) => filters.every((filter) => allows(filter, entryId, set, item)));
  const located = itemsIn(data, first.items);
  const kept = located === undefined ? [] : located.kind === "list" ? located.items.filter(visible)
    : plainObject(located.entries.filter(([, item]) => visible(item)));
  return first.items === undefined ? kept : replaced(data, first.items.split("."), kept);
}

/** A choice in Data filters: a value, or "all" / "none" (shown in the admin's language). */
export interface FilterOption {
  readonly scope: string;
  readonly label: string;
  readonly kind?: "all" | "unset";
}

/**
 * The choices for `filter` on `entryId`: "All", "None" (if offered), then the values from `answer` (the options
 * action's answer, or the action's own for `fromItems`), each once. Values too long to name in a rule are left out
 * (only "All" shows their items).
 */
export function filterOptions(filter: DataFilter, entryId: string, answer: unknown): FilterOption[] {
  const values = new Map<string, string>();
  const add = (id: unknown, name: unknown): void => {
    if (isValue(id) && id !== "" && String(id).length <= MAX_VALUE_LENGTH && !values.has(String(id))) {
      values.set(String(id), typeof name === "string" && name.trim() !== "" ? name.trim().slice(0, 200) : String(id));
    }
  };
  const options = filter.options;
  if ("fixed" in options) {
    options.fixed.forEach((option) => { add(option.value, option.label); });
  } else if ("fromItems" in options) {
    const located = itemsIn(answer, filter.items);
    const items = located === undefined ? [] : located.kind === "list" ? located.items : located.entries.map(([, item]) => item);
    items.forEach((item) => { (valuesOf(item, filter.value) ?? []).forEach((value) => { add(value, String(value)); }); });
  } else {
    const located = itemsIn(answer, options.items);
    const { id, label: name } = options;
    if (located?.kind === "list") {
      for (const item of located.items) {
        if (isValue(item)) {
          add(item, String(item));
        } else if (id !== undefined) {
          add(valueAt(item, id), name === undefined ? undefined : valueAt(item, name));
        }
      }
    } else if (located?.kind === "map") {
      for (const [mapKey, item] of located.entries) {
        add(id === undefined ? mapKey : valueAt(item, id), name === undefined ? mapKey : valueAt(item, name));
      }
    }
  }
  return [
    { scope: allScope(entryId, filter.name), label: "All", kind: "all" },
    ...(filter.unset ? [{ scope: unsetScope(entryId, filter.name), label: "None", kind: "unset" as const }] : []),
    ...[...values.entries()].map(([value, name]) => ({ scope: valueScope(entryId, filter.name, value), label: name })),
  ];
}

/** What the manifest checks need to know about an action. */
interface FilteredAction {
  readonly name: string;
  readonly service: string;
  readonly access: "read" | "write";
  readonly fields: readonly string[];
  readonly filters?: readonly DataFilter[] | undefined;
}

/** A kept field covers `path` under `items` whether the items are a list (items.x) or a map (items.*.x). */
function keeps(action: FilteredAction, items: string | undefined, path: string | undefined): boolean {
  if (path === undefined) {
    return true;
  }
  const full = items === undefined ? [path, `*.${path}`] : [`${items}.${path}`, `${items}.*.${path}`];
  return full.some((candidate) => action.fields.includes(candidate)) || (items !== undefined && action.fields.includes(items));
}

/** The manifest's problems with its data filters, as sentences. */
export function filterIssues(actions: readonly FilteredAction[]): string[] {
  const issues: string[] = [];
  const shared = new Map<string, { readonly action: string; readonly filter: DataFilter }>();
  for (const action of actions) {
    const filters = action.filters ?? [];
    if (filters.length > 0 && action.access !== "read") {
      issues.push(`Action "${action.name}" is a write: it can't have data filters.`);
    }
    if (new Set(filters.map((filter) => filter.name)).size !== filters.length) {
      issues.push(`Action "${action.name}" has two data filters with the same name.`);
    }
    if (new Set(filters.map((filter) => filter.items ?? "")).size > 1) {
      issues.push(`Action "${action.name}": all its data filters must look at the same items.`);
    }
    for (const filter of filters) {
      if (!keeps(action, filter.items, filter.value)) {
        issues.push(`Action "${action.name}" filters on "${filter.items === undefined ? filter.value : `${filter.items}.${filter.value}`}", which isn't in its fields.`);
      }
      const options = filter.options;
      if ("action" in options) {
        const source = actions.find((candidate) => candidate.name === options.action);
        const kept = source !== undefined && keeps(source, options.items, options.id) && keeps(source, options.items, options.label)
          && (options.items === undefined || options.id !== undefined || source.fields.some((field) => field === options.items || field.startsWith(`${options.items ?? ""}.`)));
        if (source?.access !== "read" || source.service !== action.service || (source.filters?.length ?? 0) > 0 || !kept) {
          const named = [options.id, options.label].flatMap((path) => (path === undefined ? [] : [options.items === undefined ? path : `${options.items}.${path}`]));
          issues.push(`Action "${action.name}" takes its "${filter.name}" choices from "${options.action}", which must be an unfiltered read of the same service keeping ${named.length === 0 ? options.items ?? "its answer" : named.join(" and ")}.`);
        }
      }
      const key = `${action.service}:${filter.name}`;
      const before = shared.get(key);
      if (before === undefined) {
        shared.set(key, { action: action.name, filter });
      } else if (before.action !== action.name && (JSON.stringify(before.filter.options) !== JSON.stringify(filter.options) || before.filter.unset !== filter.unset || before.filter.label !== filter.label)) {
        issues.push(`Actions "${before.action}" and "${action.name}" both have a "${filter.name}" filter for ${action.service}, so its label, choices and unset must be the same.`);
      }
    }
  }
  return issues;
}
