/**
 * Purpose: In-memory view of the permission graph (groups are nodes, child -> parent edges).
 * Responsibilities: Detect edges that would create a cycle, compute every group a set of groups
 *                   inherits from, and find the shortest inheritance path between two groups.
 * Public APIs: GroupGraph, GraphEdge
 * Dependencies: none
 * Notes: Pure and synchronous, so the rules are unit-tested without a database. Callers build it from
 *        the edges they read inside their transaction.
 */
export interface GraphEdge {
  readonly child: string;
  readonly parent: string;
}

export class GroupGraph {
  private readonly parentsOf = new Map<string, string[]>();

  public constructor(edges: Iterable<GraphEdge>) {
    for (const edge of edges) {
      const parents = this.parentsOf.get(edge.child);
      if (parents === undefined) {
        this.parentsOf.set(edge.child, [edge.parent]);
      } else {
        parents.push(edge.parent);
      }
    }
  }

  /** True if adding child -> parent would make a group inherit from itself (directly or indirectly). */
  public wouldCreateCycle(child: string, parent: string): boolean {
    return child === parent || this.inheritedBy([parent]).has(child);
  }

  /** The given groups plus every group they inherit from, transitively. */
  public inheritedBy(groups: Iterable<string>): Set<string> {
    const seen = new Set<string>();
    const stack = [...groups];
    for (let group = stack.pop(); group !== undefined; group = stack.pop()) {
      if (seen.has(group)) {
        continue;
      }
      seen.add(group);
      stack.push(...(this.parentsOf.get(group) ?? []));
    }
    return seen;
  }

  /**
   * The shortest path from any start group up to `target` (both included), or undefined if none.
   * Breadth-first, so an admin sees the simplest reason a permission applies.
   */
  public pathTo(starts: Iterable<string>, target: string): string[] | undefined {
    const previous = new Map<string, string | null>();
    const queue: string[] = [];
    for (const start of starts) {
      if (!previous.has(start)) {
        previous.set(start, null);
        queue.push(start);
      }
    }
    // The array iterator re-reads the length, so groups pushed below are visited too (breadth-first).
    for (const group of queue) {
      if (group === target) {
        const path: string[] = [];
        for (let step: string | null | undefined = group; step !== null && step !== undefined; step = previous.get(step)) {
          path.unshift(step);
        }
        return path;
      }
      for (const parent of this.parentsOf.get(group) ?? []) {
        if (!previous.has(parent)) {
          previous.set(parent, group);
          queue.push(parent);
        }
      }
    }
    return undefined;
  }
}
