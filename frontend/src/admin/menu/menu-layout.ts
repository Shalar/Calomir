/**
 * Purpose: The menu editor's local arrangement of entries while dragging.
 * Responsibilities: Build an arrangement from the admin tree, find an entry's container, move an entry to a
 *                   container and index, and turn an entry's place into the server's {parentId, afterId}.
 * Public APIs: Layout, TOP, layoutOf, containerOf, moveEntry, placementOf, samePlacement
 * Dependencies: ../../app/types
 * Notes: Pure functions on plain arrays, so drag handling stays small. TOP is the top-level container.
 */
import type { AdminMenuEntry } from "../../app/types.js";

export const TOP = "top";

export interface Layout {
  /** Container id (TOP or a folder id) → ordered entry ids. */
  readonly containers: Readonly<Record<string, readonly string[]>>;
}

export interface Placement {
  readonly parentId: string | null;
  readonly afterId: string | null;
}

export function layoutOf(entries: readonly AdminMenuEntry[]): Layout {
  const containers: Record<string, string[]> = { [TOP]: entries.map((entry) => entry.id) };
  for (const entry of entries) {
    if (entry.kind === "folder") {
      containers[entry.id] = entry.children.map((child) => child.id);
    }
  }
  return { containers };
}

export function containerOf(layout: Layout, id: string): string | undefined {
  if (layout.containers[id] !== undefined && layout.containers[TOP]?.includes(id) === true) {
    return TOP;
  }
  return Object.keys(layout.containers).find((key) => layout.containers[key]?.includes(id) === true);
}

/** Moves `id` into `container` at `index` (clamped). */
export function moveEntry(layout: Layout, id: string, container: string, index: number): Layout {
  const containers: Record<string, string[]> = {};
  for (const [key, ids] of Object.entries(layout.containers)) {
    containers[key] = ids.filter((entry) => entry !== id);
  }
  const target = containers[container] ?? [];
  target.splice(Math.max(0, Math.min(index, target.length)), 0, id);
  containers[container] = target;
  return { containers };
}

export function placementOf(layout: Layout, id: string): Placement | undefined {
  const container = containerOf(layout, id);
  if (container === undefined) {
    return undefined;
  }
  const ids = layout.containers[container] ?? [];
  const index = ids.indexOf(id);
  return { parentId: container === TOP ? null : container, afterId: index > 0 ? (ids[index - 1] ?? null) : null };
}

export function samePlacement(a: Placement | undefined, b: Placement | undefined): boolean {
  return a?.parentId === b?.parentId && a?.afterId === b?.afterId;
}
