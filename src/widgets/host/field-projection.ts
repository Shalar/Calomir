/**
 * Purpose: Keeps only the response fields an action declares.
 * Responsibilities: Walk a JSON value along dot paths ("series.title"), through arrays, and build a copy holding
 *                   just those fields.
 * Public APIs: projectFields
 * Dependencies: none
 * Notes: A kept field must end in a primitive or an array of primitives; a path ending on an object or an array of
 *        objects keeps nothing, so a declaration like "series" can't smuggle a whole subtree through. Pure function.
 */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

interface PathTree {
  [segment: string]: PathTree;
}

function treeOf(paths: readonly string[]): PathTree {
  const root: PathTree = {};
  for (const path of paths) {
    let node = root;
    for (const segment of path.split(".")) {
      node[segment] ??= {};
      node = node[segment];
    }
  }
  return root;
}

function isPrimitive(value: unknown): value is null | boolean | number | string {
  return value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string";
}

function pick(value: unknown, tree: PathTree): Json | undefined {
  if (Array.isArray(value)) {
    return value.map((item) => pick(item, tree)).filter((item): item is Json => item !== undefined);
  }
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const result: Record<string, Json> = {};
  for (const [segment, child] of Object.entries(tree)) {
    if (!Object.hasOwn(value, segment)) {
      continue;
    }
    const inner: unknown = (value as Record<string, unknown>)[segment];
    if (Object.keys(child).length === 0) {
      if (isPrimitive(inner)) {
        result[segment] = inner;
      } else if (Array.isArray(inner) && inner.every(isPrimitive)) {
        result[segment] = inner;
      }
      continue;
    }
    const picked = pick(inner, child);
    if (picked !== undefined) {
      result[segment] = picked;
    }
  }
  return result;
}

/** A copy of `value` (an object or an array of objects) with only the declared fields. */
export function projectFields(value: unknown, fields: readonly string[]): unknown {
  return pick(value, treeOf(fields)) ?? null;
}
