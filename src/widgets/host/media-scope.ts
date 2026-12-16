/**
 * Purpose: Item scope for images and media: an action whose path or query names an item (a poster's id, a video's)
 *          only reaches items the viewer's own answer of a listing action holds.
 * Responsibilities: The `scope` schema and its manifest checks; which value of a request names the item; and every
 *                   value at a field path of an answer (lists walked, "*" for every key), to look the item up in.
 * Public APIs: scopeSchema, ItemScope, scopeIssues, scopedValueName, scopeIdPaths, valuesAtPath
 * Dependencies: zod, ./manifest-names, ./widget-actions (types)
 * Notes: The listing is called as the viewer, so its data filters and people view apply: an item a group can't see
 *        listed can't be fetched by guessing its id either. Values are compared as text (ids are often numbers in one
 *        answer and text in a path).
 */
import { z } from "zod";
import { fieldSegments, keptFieldPath } from "./manifest-names.js";
import type { WidgetAction } from "./widget-actions.js";

export const scopeSchema = z.object({
  /** A read action of the same service that lists the items (it must need no values). */
  action: z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/),
  /**
   * Where the items' ids are in its answer: a kept field ("MediaContainer.Metadata.ratingKey"), or several (an
   * episode's poster is its show's: ["Items.Id", "Items.SeriesId"]).
   */
  id: z.union([keptFieldPath, z.array(keptFieldPath).min(1).max(5)]),
  /** Which of this action's path or query values names the item; by default its only path value. */
  value: z.string().min(1).max(200).optional(),
}).strict();

export type ItemScope = z.infer<typeof scopeSchema>;

/** The name of the value that names the item: the scope's `value`, else the action's only path value. */
export function scopedValueName(action: WidgetAction): string | undefined {
  const paths = Object.keys(action.pathParams);
  return action.scope?.value ?? (paths.length === 1 ? paths[0] : undefined);
}

/** The field paths a scope finds ids at. */
export function scopeIdPaths(scope: ItemScope): readonly string[] {
  return typeof scope.id === "string" ? [scope.id] : scope.id;
}

/** Every primitive value at `path` in `value`: lists are walked, and a "*" key stands for every key. */
export function valuesAtPath(value: unknown, path: string): unknown[] {
  const walk = (current: unknown, segments: readonly string[]): unknown[] => {
    if (Array.isArray(current)) {
      return current.flatMap((item) => walk(item, segments));
    }
    const [segment, ...rest] = segments;
    if (segment === undefined) {
      return current === null || typeof current === "object" ? [] : [current];
    }
    if (typeof current !== "object" || current === null) {
      return [];
    }
    const keys = segment === "*" ? Object.keys(current) : Object.hasOwn(current, segment) ? [segment] : [];
    return keys.flatMap((key) => walk((current as Record<string, unknown>)[key], rest));
  };
  return walk(value, fieldSegments(path));
}

/** The manifest's problems with an action's item scope, as sentences. */
export function scopeIssues(action: WidgetAction, actions: readonly WidgetAction[]): string[] {
  const scope = action.scope;
  if (scope === undefined) {
    return [];
  }
  const issues: string[] = [];
  const issue = (text: string): void => { issues.push(`Action "${action.name}" ${text}`); };
  if (action.format !== "image" && action.format !== "media") {
    issue("has an item scope, which only images and media take.");
  }
  const listing = actions.find((candidate) => candidate.name === scope.action);
  const needsNothing = listing !== undefined && Object.keys(listing.pathParams).length === 0 && Object.keys(listing.inputs).length === 0
    && Object.values(listing.body ?? {}).every((spec) => spec.type === "fixed" || spec.type === "json");
  if (listing?.service !== action.service || listing.access !== "read" || !needsNothing || listing.format === "image" || listing.format === "media" || listing.format === "status") {
    issue(`takes its items from "${scope.action}", which must be a read of the same service that lists them and needs no values.`);
  } else {
    for (const path of scopeIdPaths(scope).filter((one) => !listing.fields.includes(one))) {
      issue(`looks items up at "${path}", which "${scope.action}" must keep in its fields.`);
    }
  }
  const name = scopedValueName(action);
  if (name === undefined || !(Object.hasOwn(action.pathParams, name) || Object.hasOwn(action.query, name))) {
    issue("has an item scope but no value that names the item: give the scope's \"value\" (a path or query value), or have exactly one path value.");
  }
  return issues;
}
