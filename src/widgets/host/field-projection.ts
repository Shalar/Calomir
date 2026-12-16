/**
 * Purpose: Keeps only the response fields an action declares.
 * Responsibilities: Walk a JSON value along dot paths ("series.title", "\." for a dot inside a key), through arrays and, where a segment is "*",
 *                   through every key of an object (maps keyed by id), and build a copy holding just those fields.
 * Public APIs: projectFields
 * Dependencies: ./manifest-names (fieldSegments)
 * Notes: A kept field must end in a primitive or an array of primitives; a path ending on an object or an array of
 *        objects keeps nothing, so a declaration like "series" can't smuggle a whole subtree through. Pure function.
 */
import { fieldSegments } from "./manifest-names.js";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

interface PathTree {
  [segment: string]: PathTree;
}

/** The kept paths as a tree. Nodes have no prototype, so a path like "constructor.prototype" is only a name. */
function treeOf(paths: readonly string[]): PathTree {
  const root = Object.create(null) as PathTree;
  for (const path of paths) {
    let node = root;
    for (const segment of fieldSegments(path)) {
      const next = Object.hasOwn(node, segment) ? node[segment] : undefined;
      node = next ?? (node[segment] = Object.create(null) as PathTree);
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
  // Keys come from the service: define them as plain properties, so "__proto__" is just a key.
  const keep = (name: string, kept: Json): void => { Object.defineProperty(result, name, { value: kept, enumerable: true, writable: true, configurable: true }); };
  const take = (name: string, child: PathTree): void => {
    const inner: unknown = (value as Record<string, unknown>)[name];
    if (Object.keys(child).length === 0) {
      if (isPrimitive(inner) || (Array.isArray(inner) && inner.every(isPrimitive))) {
        keep(name, inner);
      }
      return;
    }
    const picked = pick(inner, child);
    if (picked !== undefined) {
      keep(name, picked);
    }
  };
  for (const [segment, child] of Object.entries(tree)) {
    if (segment === "*") {
      // Every key here (a map keyed by id, as Deluge and qBittorrent answer); named segments beside it take precedence.
      for (const name of Object.keys(value)) {
        if (!Object.hasOwn(tree, name)) {
          take(name, child);
        }
      }
    } else if (Object.hasOwn(value, segment)) {
      take(segment, child);
    }
  }
  return result;
}

/** A copy of `value` (an object or an array of objects) with only the declared fields. */
export function projectFields(value: unknown, fields: readonly string[]): unknown {
  return pick(value, treeOf(fields)) ?? null;
}
