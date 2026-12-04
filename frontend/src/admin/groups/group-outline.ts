/**
 * Purpose: Turns group inheritance into an outline: each group listed under every group it inherits from.
 * Responsibilities: Start from the groups that inherit from nothing; nest each group under each of its parents, in
 *                   the input order; expand a group's own inheritors only the first time it appears, and point later
 *                   appearances at that first place; name a group's other parents wherever it appears; find where a
 *                   selection is shown after the outline changes.
 * Public APIs: outlineGroups, OutlineNode, selectedPlace
 * Dependencies: none (pure, unit tested)
 * Notes: Edges point from a group to what it inherits from (child → parent), as in group-layout. There's nothing to
 *        lay out, so the outline reads the same with any number of groups. The graph has no loops (the server
 *        refuses them); a loop in bad input is cut where it would repeat, and anything unreachable is listed at the
 *        top level, so every group still appears. Guest takes no part in inheritance and is left to the caller.
 */
import type { GroupNode } from "./group-layout.js";

export interface OutlineNode {
  readonly id: string;
  /** The group it's listed under here; undefined at the top level. */
  readonly parent: string | undefined;
  /** Its other parents, listed where it also appears. */
  readonly otherParents: readonly string[];
  /** Set on a later appearance of a group with inheritors: the parent under which those inheritors are listed. */
  readonly expandedUnder: string | undefined;
  readonly children: readonly OutlineNode[];
}

export function outlineGroups(groups: readonly GroupNode[]): OutlineNode[] {
  const known = new Set(groups.map((group) => group.id));
  const parentsOf = new Map(groups.map((group) => [group.id, group.parents.filter((parent) => known.has(parent) && parent !== group.id)]));
  const childrenOf = new Map<string, string[]>(groups.map((group) => [group.id, []]));
  for (const group of groups) {
    for (const parent of parentsOf.get(group.id) ?? []) {
      childrenOf.get(parent)?.push(group.id);
    }
  }
  /** Where each group was first listed (undefined: at the top level). */
  const firstUnder = new Map<string, string | undefined>();

  const visit = (id: string, parent: string | undefined, trail: ReadonlySet<string>): OutlineNode => {
    const otherParents = (parentsOf.get(id) ?? []).filter((other) => other !== parent);
    const children = childrenOf.get(id) ?? [];
    if (firstUnder.has(id)) {
      return { id, parent, otherParents, expandedUnder: children.length === 0 ? undefined : firstUnder.get(id), children: [] };
    }
    firstUnder.set(id, parent);
    const inside = new Set(trail).add(id);
    return {
      id, parent, otherParents, expandedUnder: undefined,
      children: children.filter((child) => !inside.has(child)).map((child) => visit(child, id, inside)),
    };
  };

  const roots = groups.filter((group) => (parentsOf.get(group.id) ?? []).length === 0).map((group) => visit(group.id, undefined, new Set()));
  // Only reachable with a loop in the input: list what's left at the top level rather than lose it.
  const stranded: OutlineNode[] = [];
  for (const group of groups) {
    if (!firstUnder.has(group.id)) {
      stranded.push(visit(group.id, undefined, new Set()));
    }
  }
  return [...roots, ...stranded];
}

/**
 * Where a selection is shown: the place it was made at (a key "/parent/.../id"), or, once that place is gone (the
 * outline changed meanwhile, e.g. the group got a parent), the group's first place. Undefined when the group is gone.
 */
export function selectedPlace(nodes: readonly OutlineNode[], selected: string | undefined, at: string | undefined): string | undefined {
  if (selected === undefined) {
    return undefined;
  }
  let first: string | undefined;
  const walk = (level: readonly OutlineNode[], path: string): boolean => {
    for (const entry of level) {
      const key = `${path}/${entry.id}`;
      if (entry.id === selected) {
        if (key === at) {
          return true;
        }
        first ??= key;
      }
      if (walk(entry.children, key)) {
        return true;
      }
    }
    return false;
  };
  return walk(nodes, "") ? at : first;
}
