/**
 * Purpose: MikroORM entity for one entry of the left navigation menu: a folder or an item.
 * Responsibilities: Define calomir_menu_item: kind, parent folder, fractional position, label, URL, how it
 *                   opens, icon, enabled flag, the last framing check and an optimistic-concurrency version.
 * Public APIs: MenuItem, MenuItemSchema, MenuEntryKind, MenuOpenMode, FrameStatus
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: Folders are top level only and items nest at most one folder deep (enforced by MenuAdminService).
 *        `position` is a base-62 fractional-index key compared by code unit, so it is sorted in code,
 *        never with ORDER BY (database collations disagree on case).
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";

export type MenuEntryKind = "folder" | "item";
/** "frame": opens inside the dashboard (default). "tab": opens in a new browser tab. */
export type MenuOpenMode = "frame" | "tab";
/** Result of the last check of whether the item's site allows being framed by the dashboard. */
export type FrameStatus = "allowed" | "blocked" | "unknown";

export const MenuItemSchema = defineEntity({
  name: "MenuItem",
  tableName: "calomir_menu_item",
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    kind: p.string().length(16).$type<MenuEntryKind>(),
    parent: () => p.manyToOne(MenuItem).mapToPk().nullable().deleteRule("cascade").index(),
    position: p.string().length(255),
    label: p.string().length(128),
    url: p.text().nullable(),
    /** How Calomir's server reaches the app (a Docker name, say): for status badges, and to map widgets' links to url. */
    pingUrl: p.text().nullable(),
    openMode: p.string().length(16).$type<MenuOpenMode>().default("frame"),
    icon: p.string().length(255).nullable(),
    enabled: p.boolean().default(true),
    frameStatus: p.string().length(16).$type<FrameStatus>().nullable(),
    version: p.integer().default(1),
    createdAt: p.datetime().onCreate(() => new Date()),
    updatedAt: p.datetime().onCreate(() => new Date()),
  },
});

export class MenuItem extends MenuItemSchema.class {}
MenuItemSchema.setClass(MenuItem);
