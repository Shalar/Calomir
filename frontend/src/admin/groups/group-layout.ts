/**
 * Purpose: Lays out the group inheritance graph in layers: groups at the top inherit from nothing, each group sits
 *          below everything it inherits from, and each group is drawn once.
 * Responsibilities: Assign layers by longest path from the roots; order groups within a layer to reduce crossing
 *                   edges (barycenter sweeps, keeping the input order for ties so the picture stays stable); work out
 *                   who a group inherits from and who inherits from it, transitively, for highlighting.
 * Public APIs: layoutGroups, related, GroupNode, GroupLayout
 * Dependencies: none (pure, unit tested)
 * Notes: Edges point from a group to what it inherits from (child → parent). The graph has no loops: the server
 *        refuses them. Guest takes no part in inheritance and is left out (the page shows it apart).
 */
export interface GroupNode {
  readonly id: string;
  readonly parents: readonly string[];
}

export interface GroupLayout {
  /** Group ids per layer, top (roots) first, in drawing order. */
  readonly layers: readonly (readonly string[])[];
  /** Each group's layer and position within it. */
  readonly position: ReadonlyMap<string, { readonly layer: number; readonly index: number }>;
}

export function layoutGroups(groups: readonly GroupNode[]): GroupLayout {
  const byId = new Map(groups.map((group) => [group.id, group]));
  const layerOf = new Map<string, number>();
  const visiting = new Set<string>();
  const layer = (id: string): number => {
    const known = layerOf.get(id);
    if (known !== undefined) {
      return known;
    }
    if (visiting.has(id)) {
      return 0; // Never happens with server data (no loops); guards against bad input.
    }
    visiting.add(id);
    const parents = (byId.get(id)?.parents ?? []).filter((parent) => byId.has(parent));
    const value = parents.length === 0 ? 0 : 1 + Math.max(...parents.map(layer));
    visiting.delete(id);
    layerOf.set(id, value);
    return value;
  };
  const layers: string[][] = [];
  for (const group of groups) {
    const index = layer(group.id);
    (layers[index] ??= []).push(group.id);
  }
  const filled = layers.map((ids) => ids);
  const children = new Map<string, string[]>();
  for (const group of groups) {
    for (const parent of group.parents) {
      children.set(parent, [...(children.get(parent) ?? []), group.id]);
    }
  }
  const orderIn = (ids: readonly string[]): Map<string, number> => new Map(ids.map((id, index) => [id, index]));
  const sortBy = (ids: string[], neighbours: (id: string) => readonly string[], reference: Map<string, number>): string[] => {
    const original = orderIn(ids);
    const centre = (id: string): number => {
      const placed = neighbours(id).map((neighbour) => reference.get(neighbour)).filter((value): value is number => value !== undefined);
      return placed.length === 0 ? (original.get(id) ?? 0) : placed.reduce((sum, value) => sum + value, 0) / placed.length;
    };
    return [...ids].sort((a, b) => centre(a) - centre(b) || (original.get(a) ?? 0) - (original.get(b) ?? 0));
  };
  // A few down and up sweeps: each layer is ordered by the average position of its neighbours in the next one.
  for (let sweep = 0; sweep < 4; sweep += 1) {
    for (let index = 1; index < filled.length; index += 1) {
      filled[index] = sortBy(filled[index] ?? [], (id) => byId.get(id)?.parents ?? [], orderIn(filled[index - 1] ?? []));
    }
    for (let index = filled.length - 2; index >= 0; index -= 1) {
      filled[index] = sortBy(filled[index] ?? [], (id) => children.get(id) ?? [], orderIn(filled[index + 1] ?? []));
    }
  }
  const position = new Map<string, { layer: number; index: number }>();
  filled.forEach((ids, layerIndex) => { ids.forEach((id, index) => { position.set(id, { layer: layerIndex, index }); }); });
  return { layers: filled, position };
}

/** Everything `id` inherits from (above) and everything that inherits from it (below), transitively. */
export function related(groups: readonly GroupNode[], id: string): { readonly above: ReadonlySet<string>; readonly below: ReadonlySet<string> } {
  const parentsOf = new Map(groups.map((group) => [group.id, group.parents]));
  const childrenOf = new Map<string, string[]>();
  for (const group of groups) {
    for (const parent of group.parents) {
      childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), group.id]);
    }
  }
  const walk = (start: string, next: (id: string) => readonly string[]): Set<string> => {
    const seen = new Set<string>();
    const queue = [...next(start)];
    while (queue.length > 0) {
      const current = queue.shift() ?? "";
      if (!seen.has(current)) {
        seen.add(current);
        queue.push(...next(current));
      }
    }
    return seen;
  };
  return { above: walk(id, (current) => parentsOf.get(current) ?? []), below: walk(id, (current) => childrenOf.get(current) ?? []) };
}
