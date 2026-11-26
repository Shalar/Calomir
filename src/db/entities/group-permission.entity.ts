/**
 * Purpose: MikroORM entity for a permission granted directly to a group.
 * Responsibilities: Define calomir_group_permission (one row per group and permission).
 * Public APIs: GroupPermission, GroupPermissionSchema
 * Dependencies: @mikro-orm/core defineEntity, ./group.entity
 * Notes: Permissions are allow-only; there is no deny row.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { Group } from "./group.entity.js";

export const GroupPermissionSchema = defineEntity({
  name: "GroupPermission",
  tableName: "calomir_group_permission",
  uniques: [{ properties: ["group", "permission"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    group: () => p.manyToOne(Group).mapToPk().deleteRule("cascade"),
    permission: p.string().length(128),
  },
});

export class GroupPermission extends GroupPermissionSchema.class {}
GroupPermissionSchema.setClass(GroupPermission);
