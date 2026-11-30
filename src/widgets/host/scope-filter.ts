/**
 * Purpose: Applies a manifest's declarative scope filter to a response, for one viewer.
 * Responsibilities: For "tags" filters: keep an item only when one of its tags is granted, or it has no tags and
 *                   "No tag" is granted; build the scope names; read values along dot paths.
 * Public APIs: applyScopeFilter, tagScope, untaggedScope, valueAt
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

export function applyScopeFilter(filter: ScopeFilter, data: unknown, entryId: string, granted: ReadonlySet<string>): unknown[] {
  if (!Array.isArray(data)) {
    return [];
  }
  return data.filter((item) => {
    const tags = valueAt(item, filter.itemTagsPath);
    if (!Array.isArray(tags) || !tags.every((tag) => typeof tag === "number" || typeof tag === "string")) {
      return false;
    }
    if (tags.length === 0) {
      return filter.untagged && granted.has(untaggedScope(entryId));
    }
    return tags.some((tag) => granted.has(tagScope(entryId, tag)));
  });
}
