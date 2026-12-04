/**
 * Purpose: Reads the whole menu from the database as one ordered snapshot.
 * Responsibilities: Load entries and group rules, sort by fractional position (code-unit order, ties by id),
 *                   and cache the snapshot until the menu version changes.
 * Public APIs: MenuStore
 * Dependencies: @nestjs/common, ../db, ../system/version-counter, ./menu-types
 * Notes: Group deletion cascades to rules without bumping the menu version, so the cache key also includes
 *        the authz version (bumped by every group change).
 */
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle, type Em } from "../db/database-handle.js";
import { MenuItem, MenuItemGroup, MenuItemUser } from "../db/entities/index.js";
import { VersionCounter, VersionKeys } from "../system/version-counter.js";
import type { MenuSnapshot, SnapshotEntry } from "./menu-types.js";

export function comparePositions(a: { readonly position: string; readonly id: string }, b: { readonly position: string; readonly id: string }): number {
  if (a.position !== b.position) {
    return a.position < b.position ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

@Injectable()
export class MenuStore {
  private readonly menuVersion = new VersionCounter(VersionKeys.menu);
  private readonly authzVersion = new VersionCounter(VersionKeys.authz);
  private cached: { readonly key: string; readonly snapshot: MenuSnapshot } | undefined;

  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async snapshot(): Promise<MenuSnapshot> {
    const em = this.database.fork();
    const [menu, authz] = await Promise.all([this.menuVersion.read(em), this.authzVersion.read(em)]);
    const key = `${String(menu)}:${String(authz)}`;
    if (this.cached?.key === key) {
      return this.cached.snapshot;
    }
    const snapshot = await MenuStore.load(em, menu);
    this.cached = { key, snapshot };
    return snapshot;
  }

  /** Loads without caching, inside the caller's transaction. */
  public static async load(em: Em, menuVersion: number): Promise<MenuSnapshot> {
    const [items, rules, userRules] = await Promise.all([em.find(MenuItem, {}), em.find(MenuItemGroup, {}), em.find(MenuItemUser, {})]);
    const allow = new Map<string, string[]>();
    const deny = new Map<string, string[]>();
    const allowUsers = new Map<string, string[]>();
    const denyUsers = new Map<string, string[]>();
    for (const rule of rules) {
      const target = rule.rule === "deny" ? deny : allow;
      target.set(rule.item, [...(target.get(rule.item) ?? []), rule.group]);
    }
    for (const rule of userRules) {
      const target = rule.rule === "deny" ? denyUsers : allowUsers;
      target.set(rule.item, [...(target.get(rule.item) ?? []), rule.user]);
    }
    const entries: SnapshotEntry[] = items.map((item) => ({
      id: item.id,
      kind: item.kind,
      parentId: item.parent ?? null,
      position: item.position,
      label: item.label,
      url: item.url ?? null,
      pingUrl: item.pingUrl ?? null,
      openMode: item.openMode,
      icon: item.icon ?? null,
      enabled: item.enabled,
      frameStatus: item.frameStatus ?? null,
      version: item.version,
      allowGroups: (allow.get(item.id) ?? []).sort(),
      denyGroups: (deny.get(item.id) ?? []).sort(),
      allowUsers: (allowUsers.get(item.id) ?? []).sort(),
      denyUsers: (denyUsers.get(item.id) ?? []).sort(),
    }));
    entries.sort(comparePositions);
    return { menuVersion, entries };
  }
}
