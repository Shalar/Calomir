/**
 * Purpose: Applies a manifest's declarative scope filter to a response, for one viewer.
 * Responsibilities: For "tags" filters: keep an item only when one of its tags (or its single tag) is granted, or it
 *                   has no tags and "No tag" is granted, in the answer itself or in the list at its listPath (the
 *                   answer keeps its shape); build the scope names; read values along dot paths.
 * Public APIs: applyScopeFilter, itemsOf, tagScope, untaggedScope, valueAt
 * Dependencies: ./widget-manifest
 * Notes: Fails closed: a response that isn't a list, or an item whose tags can't be read, shows nothing. Scopes are
 *        per service entry, so the same tag on two Sonarr instances is two different scopes.
 */
import type { ScopeFilter } from "./widget-manifest.js";

export function tagScope(entryId: string, tagId: string | number): string {
  return `${entryId}:tag:${String(tagId)}`;
}

export function untaggedScope(entryId: string): string {
  return `${entryId}:untagged`;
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

/** The items of an answer: the answer itself, or the list at `listPath` inside it (undefined if there's none). */
export function itemsOf(data: unknown, listPath: string | undefined): unknown {
  return listPath === undefined ? data : valueAt(data, listPath);
}

/** A copy of `data` with the list at `path` replaced by `list` (the objects on the way are copied, not changed). */
function withList(data: unknown, path: readonly string[], list: unknown[]): unknown {
  const [segment, ...rest] = path;
  if (segment === undefined) {
    return list;
  }
  const copy: Record<string, unknown> = {};
  if (typeof data === "object" && data !== null && !Array.isArray(data)) {
    for (const [name, value] of Object.entries(data)) {
      Object.defineProperty(copy, name, { value, enumerable: true, writable: true, configurable: true });
    }
  }
  Object.defineProperty(copy, segment, { value: withList(copy[segment], rest, list), enumerable: true, writable: true, configurable: true });
  return copy;
}

/** An item's tag ids: a list as it is, a single id as a list of one, nothing (null) as none; undefined if unreadable. */
function tagsOf(item: unknown, path: string): readonly (string | number)[] | undefined {
  const value = valueAt(item, path);
  if (Array.isArray(value)) {
    return value.every((tag) => typeof tag === "number" || typeof tag === "string") ? value : undefined;
  }
  if (typeof value === "number" || typeof value === "string") {
    return [value];
  }
  return value === null ? [] : undefined;
}

/**
 * Keeps the items the viewer may see. With `listPath` the answer keeps its shape and only the list inside it is
 * filtered. Fails closed: no list means no items, and an item whose tags can't be read isn't shown.
 */
export function applyScopeFilter(filter: ScopeFilter, data: unknown, entryId: string, granted: ReadonlySet<string>): unknown {
  const items = itemsOf(data, filter.listPath);
  const kept = (Array.isArray(items) ? items : []).filter((item) => {
    const tags = tagsOf(item, filter.itemTagsPath);
    if (tags === undefined) {
      return false;
    }
    if (tags.length === 0) {
      return filter.untagged && granted.has(untaggedScope(entryId));
    }
    return tags.some((tag) => granted.has(tagScope(entryId, tag)));
  });
  return filter.listPath === undefined ? kept : withList(data, filter.listPath.split("."), kept);
}
