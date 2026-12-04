/**
 * Purpose: Decides which menu entries one principal sees.
 * Responsibilities: Apply each item's rules (enabled, then deny groups, then allow groups) against the
 *                   principal's groups, keep folders that still hold a visible item, and shape the result.
 * Public APIs: isItemVisible, buildUserMenu, buildAdminMenu
 * Dependencies: ./menu-types
 * Notes: `groups` includes inherited groups, so allowing or denying a parent group also covers groups that
 *        inherit from it. Deny wins over allow. An item with no allowed groups is visible to nobody.
 *        Pure functions: no database access, easy to unit test.
 */
import type { AdminMenu, AdminMenuEntry, MenuSnapshot, SnapshotEntry, UserMenu, UserMenuEntry, UserMenuItem } from "./menu-types.js";

/** `audience`: the viewer's groups plus their own user id (PermissionResolver.audienceOf). Deny wins. */
export function isItemVisible(entry: SnapshotEntry, audience: ReadonlySet<string>): boolean {
  if (entry.kind !== "item" || !entry.enabled || entry.url === null) {
    return false;
  }
  if ([...entry.denyGroups, ...entry.denyUsers].some((target) => audience.has(target))) {
    return false;
  }
  return [...entry.allowGroups, ...entry.allowUsers].some((target) => audience.has(target));
}

function originOrNull(url: string | null): string | null {
  try {
    return url === null ? null : new URL(url).origin;
  } catch {
    return null;
  }
}

function toUserItem(entry: SnapshotEntry): UserMenuItem {
  return {
    kind: "item", id: entry.id, label: entry.label, url: entry.url ?? "", pingOrigin: originOrNull(entry.pingUrl),
    openMode: entry.openMode, icon: entry.icon, frameStatus: entry.frameStatus,
  };
}

export function buildUserMenu(snapshot: MenuSnapshot, groups: ReadonlySet<string>): UserMenu {
  const childrenOf = new Map<string, UserMenuItem[]>();
  for (const entry of snapshot.entries) {
    if (entry.parentId !== null && isItemVisible(entry, groups)) {
      const list = childrenOf.get(entry.parentId) ?? [];
      list.push(toUserItem(entry));
      childrenOf.set(entry.parentId, list);
    }
  }
  const entries: UserMenuEntry[] = [];
  for (const entry of snapshot.entries) {
    if (entry.parentId !== null) {
      continue;
    }
    if (entry.kind === "folder") {
      const items = childrenOf.get(entry.id) ?? [];
      if (entry.enabled && items.length > 0) {
        entries.push({ kind: "folder", id: entry.id, label: entry.label, icon: entry.icon, items });
      }
    } else if (isItemVisible(entry, groups)) {
      entries.push(toUserItem(entry));
    }
  }
  return { entries };
}

export function buildAdminMenu(snapshot: MenuSnapshot): AdminMenu {
  const children = new Map<string, AdminMenuEntry[]>();
  for (const entry of snapshot.entries) {
    if (entry.parentId !== null) {
      const list = children.get(entry.parentId) ?? [];
      list.push({ ...entry, children: [] });
      children.set(entry.parentId, list);
    }
  }
  const entries = snapshot.entries
    .filter((entry) => entry.parentId === null)
    .map((entry) => ({ ...entry, children: children.get(entry.id) ?? [] }));
  return { menuVersion: snapshot.menuVersion, entries };
}
