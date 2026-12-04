/**
 * Purpose: Admin changes to the menu: create, edit, move, delete, and framing checks.
 * Responsibilities: Enforce structure (folders top level only, items at most one folder deep), compute
 *                   fractional positions, check each entry's version (optimistic concurrency), replace group
 *                   and per-user rules, and bump the menu version in the same transaction as every change.
 * Public APIs: MenuAdminService
 * Dependencies: @nestjs/common, fractional-indexing, ../db, ../system/version-counter, ./menu-store, ./frame-probe,
 *               ../icons/icon-cache
 * Notes: Taking the menu-version row lock first serializes all menu writes, so positions are computed
 *        from fresh data. A stale version gets StaleWriteError carrying the current admin tree.
 *        A remote icon is grabbed before the save is written (for at most ICON_WAIT_MS), so open dashboards
 *        that follow the change find it already cached instead of a 404.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import { DatabaseHandle, type Em } from "../db/database-handle.js";
import { Group, MenuItem, MenuItemGroup, MenuItemUser, User } from "../db/entities/index.js";
import type { FrameStatus } from "../db/entities/menu-item.entity.js";
import { InvalidInputError, NotFoundError, StaleWriteError } from "../errors/app-errors.js";
import { VersionCounter, VersionKeys } from "../system/version-counter.js";
import { IconCache } from "../icons/icon-cache.js";
import { FRAME_PROBE, type FrameProbe } from "./frame-probe.js";
import { buildAdminMenu } from "./menu-filter.js";
import type { MenuEntryCreate, MenuEntryUpdate, MenuMove } from "./menu-schemas.js";
import { comparePositions, MenuStore } from "./menu-store.js";
import type { AdminMenu } from "./menu-types.js";

/** How long a save waits for a remote icon to be grabbed; a slower fetch finishes in the background. */
const ICON_WAIT_MS = 5000;

@Injectable()
export class MenuAdminService {
  private readonly version = new VersionCounter(VersionKeys.menu);

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(FRAME_PROBE) private readonly probe: FrameProbe,
    @Inject(IconCache) private readonly icons: IconCache,
  ) {}

  public async tree(): Promise<AdminMenu> {
    const em = this.database.fork();
    return buildAdminMenu(await MenuStore.load(em, await this.version.read(em)));
  }

  public async create(input: MenuEntryCreate): Promise<string> {
    const id = randomUUID();
    await this.write(async (em) => {
      const parentId = input.kind === "item" ? (input.parentId ?? null) : null;
      if (parentId !== null) {
        await this.requireFolder(em, parentId);
      }
      const siblings = await this.siblings(em, parentId, undefined);
      const position = generateKeyBetween(siblings.at(-1)?.position ?? null, null);
      const now = new Date();
      await em.insert(MenuItem, {
        id, kind: input.kind, parent: parentId, position, label: input.label,
        url: input.kind === "item" ? input.url : null,
        pingUrl: input.kind === "item" ? (input.pingUrl ?? null) : null,
        openMode: input.kind === "item" ? (input.openMode ?? "frame") : "frame",
        icon: input.icon ?? null, enabled: input.enabled ?? true, frameStatus: null, version: 1, createdAt: now, updatedAt: now,
      });
      if (input.kind === "item") {
        await this.replaceRules(em, id, input.allowGroups ?? [], input.denyGroups ?? []);
        await MenuAdminService.replaceUserRules(em, id, input.allowUsers ?? [], input.denyUsers ?? []);
      }
    });
    return id;
  }

  public async update(id: string, input: MenuEntryUpdate): Promise<void> {
    await this.write(async (em) => {
      const entry = await this.requireCurrent(em, id, input.version);
      if (entry.kind === "folder" && (input.url !== undefined || input.pingUrl !== undefined || input.openMode !== undefined || input.allowGroups !== undefined || input.denyGroups !== undefined
        || input.allowUsers !== undefined || input.denyUsers !== undefined)) {
        throw new InvalidInputError("Folders have only a label, an icon and an enabled flag; visibility comes from their items.");
      }
      const urlChanged = input.url !== undefined && input.url !== entry.url;
      await em.nativeUpdate(MenuItem, { id }, {
        ...(input.label === undefined ? {} : { label: input.label }),
        ...(input.url === undefined ? {} : { url: input.url }),
        ...(input.pingUrl === undefined ? {} : { pingUrl: input.pingUrl }),
        ...(input.openMode === undefined ? {} : { openMode: input.openMode }),
        ...(input.icon === undefined ? {} : { icon: input.icon }),
        ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
        ...(urlChanged ? { frameStatus: null } : {}),
        version: entry.version + 1,
        updatedAt: new Date(),
      });
      if (input.allowGroups !== undefined || input.denyGroups !== undefined) {
        const current = await em.find(MenuItemGroup, { item: id });
        const allow = input.allowGroups ?? current.filter((rule) => rule.rule === "allow").map((rule) => rule.group);
        const deny = input.denyGroups ?? current.filter((rule) => rule.rule === "deny").map((rule) => rule.group);
        await this.replaceRules(em, id, allow, deny);
      }
      if (input.allowUsers !== undefined || input.denyUsers !== undefined) {
        const current = await em.find(MenuItemUser, { item: id });
        const allow = input.allowUsers ?? current.filter((rule) => rule.rule === "allow").map((rule) => rule.user);
        const deny = input.denyUsers ?? current.filter((rule) => rule.rule === "deny").map((rule) => rule.user);
        await MenuAdminService.replaceUserRules(em, id, allow, deny);
      }
    });
  }

  public async move(id: string, input: MenuMove): Promise<void> {
    await this.write(async (em) => {
      const entry = await this.requireCurrent(em, id, input.version);
      if (input.parentId !== null) {
        if (entry.kind === "folder") {
          throw new InvalidInputError("Folders can't go inside other folders.");
        }
        await this.requireFolder(em, input.parentId);
      }
      let siblings = await this.siblings(em, input.parentId, id);
      if (MenuAdminService.hasDuplicatePositions(siblings)) {
        siblings = await this.rebalance(em, siblings);
      }
      const afterIndex = input.afterId === null ? -1 : siblings.findIndex((sibling) => sibling.id === input.afterId);
      if (afterIndex === -1 && input.afterId !== null) {
        throw new StaleWriteError("The menu changed while you were moving this entry.", await this.treeIn(em));
      }
      const before = siblings[afterIndex]?.position ?? null;
      const after = siblings[afterIndex + 1]?.position ?? null;
      await em.nativeUpdate(MenuItem, { id }, { parent: input.parentId, position: generateKeyBetween(before, after), version: entry.version + 1, updatedAt: new Date() });
    });
  }

  /** Deletes an entry. A folder's items move to the end of the top level instead of being deleted. */
  public async delete(id: string): Promise<void> {
    await this.write(async (em) => {
      const entry = await em.findOne(MenuItem, { id });
      if (entry === null) {
        return;
      }
      if (entry.kind === "folder") {
        const children = (await em.find(MenuItem, { parent: id })).sort(comparePositions);
        const top = await this.siblings(em, null, id);
        const keys = generateNKeysBetween(top.at(-1)?.position ?? null, null, children.length);
        for (const [index, child] of children.entries()) {
          await em.nativeUpdate(MenuItem, { id: child.id }, { parent: null, position: keys[index] ?? "", version: child.version + 1, updatedAt: new Date() });
        }
      }
      await em.nativeDelete(MenuItem, { id });
    });
  }

  /** Re-checks framing for an item against the dashboard origin and stores the result. */
  public async checkFraming(id: string, dashboardOrigin: string): Promise<FrameStatus> {
    const entry = await this.database.fork().findOne(MenuItem, { id });
    if (entry?.kind !== "item" || entry.url == null) {
      throw new NotFoundError("Menu item not found.");
    }
    const status = await this.probe.check(entry.url, dashboardOrigin);
    await this.write(async (em) => {
      // Only store the result if the URL hasn't changed meanwhile; this is not a user edit, so no version bump.
      await em.nativeUpdate(MenuItem, { id, url: entry.url }, { frameStatus: status });
    });
    return status;
  }

  /**
   * Before a save: grabs the icon the entry will have (the changed icon or URL, else the stored one) so it is
   * cached when clients learn of the change. Waits at most ICON_WAIT_MS and never throws. Returns true when
   * there was nothing to grab or the grab finished (otherwise it goes on, and the caller warms again later).
   */
  public async prewarmIcon(changes: { readonly icon?: string | null | undefined; readonly url?: string | undefined }, id?: string): Promise<boolean> {
    if (changes.icon === undefined && changes.url === undefined) {
      return true;
    }
    const stored = id === undefined ? null : await this.database.fork().findOne(MenuItem, { id });
    const icon = changes.icon === undefined ? stored?.icon ?? null : changes.icon;
    const url = changes.url ?? stored?.url ?? null;
    let timer: NodeJS.Timeout | undefined;
    const waited = new Promise<boolean>((resolve) => { timer = setTimeout(() => { resolve(false); }, ICON_WAIT_MS); });
    const warmed = this.icons.warm(icon, url).then(() => true, () => true);
    const done = await Promise.race([warmed, waited]);
    clearTimeout(timer);
    return done;
  }

  /** Grabs the entry's icon into the local cache when it comes from another site (e.g. hl-, mdi-, favicon). */
  public async warmIcon(id: string): Promise<void> {
    const entry = await this.database.fork().findOne(MenuItem, { id });
    if (entry !== null) {
      await this.icons.warm(entry.icon ?? null, entry.url ?? null);
    }
  }

  private async write(work: (em: Em) => Promise<void>): Promise<void> {
    await this.database.fork().transactional(async (em) => {
      await this.version.bumpLocked(em);
      await work(em);
    });
  }

  private async treeIn(em: Em): Promise<AdminMenu> {
    return buildAdminMenu(await MenuStore.load(em, await this.version.read(em)));
  }

  private async requireCurrent(em: Em, id: string, version: number): Promise<MenuItem> {
    const entry = await em.findOne(MenuItem, { id });
    if (entry === null) {
      throw new NotFoundError("Menu entry not found.");
    }
    if (entry.version !== version) {
      throw new StaleWriteError("Someone else changed this entry. The current menu is attached.", await this.treeIn(em));
    }
    return entry;
  }

  private async requireFolder(em: Em, id: string): Promise<void> {
    const parent = await em.findOne(MenuItem, { id });
    if (parent === null) {
      throw new NotFoundError("Folder not found.");
    }
    if (parent.kind !== "folder") {
      throw new InvalidInputError("Items can only go inside folders.");
    }
  }

  private async siblings(em: Em, parentId: string | null, excludeId: string | undefined): Promise<MenuItem[]> {
    const rows = await em.find(MenuItem, { parent: parentId });
    return rows.filter((row) => row.id !== excludeId).sort(comparePositions);
  }

  private static hasDuplicatePositions(sorted: readonly MenuItem[]): boolean {
    return sorted.some((row, index) => index > 0 && sorted[index - 1]?.position === row.position);
  }

  /** Gives siblings fresh, distinct keys in their current order (only needed after a tie). */
  private async rebalance(em: Em, sorted: readonly MenuItem[]): Promise<MenuItem[]> {
    const keys = generateNKeysBetween(null, null, sorted.length);
    for (const [index, row] of sorted.entries()) {
      row.position = keys[index] ?? row.position;
      await em.nativeUpdate(MenuItem, { id: row.id }, { position: row.position });
    }
    return [...sorted];
  }

  /** Rules naming individual users; deny wins over allow for the same user, as for groups. */
  private static async replaceUserRules(em: Em, itemId: string, allow: readonly string[], deny: readonly string[]): Promise<void> {
    const denySet = new Set(deny);
    const allowSet = new Set(allow.filter((user) => !denySet.has(user)));
    const wanted = [...allowSet, ...denySet];
    if (wanted.length > 0 && (await em.count(User, { id: { $in: wanted } })) !== wanted.length) {
      throw new NotFoundError("A selected person doesn't exist.");
    }
    await em.nativeDelete(MenuItemUser, { item: itemId });
    for (const user of allowSet) {
      await em.insert(MenuItemUser, { id: randomUUID(), item: itemId, user, rule: "allow" });
    }
    for (const user of denySet) {
      await em.insert(MenuItemUser, { id: randomUUID(), item: itemId, user, rule: "deny" });
    }
  }

  private async replaceRules(em: Em, itemId: string, allow: readonly string[], deny: readonly string[]): Promise<void> {
    const denySet = new Set(deny);
    const allowSet = new Set(allow.filter((group) => !denySet.has(group)));
    const wanted = [...allowSet, ...denySet];
    if (wanted.length > 0 && (await em.count(Group, { id: { $in: wanted } })) !== wanted.length) {
      throw new NotFoundError("A selected group doesn't exist.");
    }
    await em.nativeDelete(MenuItemGroup, { item: itemId });
    for (const group of allowSet) {
      await em.insert(MenuItemGroup, { id: randomUUID(), item: itemId, group, rule: "allow" });
    }
    for (const group of denySet) {
      await em.insert(MenuItemGroup, { id: randomUUID(), item: itemId, group, rule: "deny" });
    }
  }
}
