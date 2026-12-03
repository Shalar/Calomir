/**
 * Purpose: MikroORM entity for a menu item's rule about one user (allow or deny), next to its group rules.
 * Responsibilities: Define calomir_menu_item_user, unique per (item, user).
 * Public APIs: MenuItemUser, MenuItemUserSchema
 * Dependencies: @mikro-orm/core defineEntity, ./menu-item.entity, ./user.entity, ./menu-item-group.entity (rule type)
 * Notes: A user's own rules count like one more group of theirs (deny still wins). Deleting the user deletes them.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import type { MenuGroupRule } from "./menu-item-group.entity.js";
import { MenuItem } from "./menu-item.entity.js";
import { User } from "./user.entity.js";

export const MenuItemUserSchema = defineEntity({
  name: "MenuItemUser",
  tableName: "calomir_menu_item_user",
  uniques: [{ properties: ["item", "user"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    item: () => p.manyToOne(MenuItem).mapToPk().deleteRule("cascade"),
    user: () => p.manyToOne(User).mapToPk().deleteRule("cascade").index(),
    rule: p.string().length(8).$type<MenuGroupRule>(),
  },
});

export class MenuItemUser extends MenuItemUserSchema.class {}
MenuItemUserSchema.setClass(MenuItemUser);
