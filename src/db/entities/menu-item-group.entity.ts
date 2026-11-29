/**
 * Purpose: MikroORM entity for a menu item's group rules.
 * Responsibilities: Define calomir_menu_item_group: a group that may see the item ("allow") or that hides
 *                   it ("deny", applied after the allowed groups).
 * Public APIs: MenuItemGroup, MenuItemGroupSchema, MenuGroupRule
 * Dependencies: @mikro-orm/core defineEntity, ./menu-item.entity, ./group.entity
 * Notes: One rule per (item, group). Folders have no rules: a folder shows when it holds a visible item.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { Group } from "./group.entity.js";
import { MenuItem } from "./menu-item.entity.js";

export type MenuGroupRule = "allow" | "deny";

export const MenuItemGroupSchema = defineEntity({
  name: "MenuItemGroup",
  tableName: "calomir_menu_item_group",
  uniques: [{ properties: ["item", "group"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    item: () => p.manyToOne(MenuItem).mapToPk().deleteRule("cascade"),
    group: () => p.manyToOne(Group).mapToPk().deleteRule("cascade").index(),
    rule: p.string().length(8).$type<MenuGroupRule>(),
  },
});

export class MenuItemGroup extends MenuItemGroupSchema.class {}
MenuItemGroupSchema.setClass(MenuItemGroup);
