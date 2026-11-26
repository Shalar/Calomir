/**
 * Purpose: MikroORM entity for permission groups, the nodes of the permission graph.
 * Responsibilities: Define the calomir_group table.
 * Public APIs: Group, GroupSchema
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: `key` is a stable slug. Built-in groups (guest, administrators) can't be deleted.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";

export const GroupSchema = defineEntity({
  name: "Group",
  tableName: "calomir_group",
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    key: p.string().length(64).unique(),
    name: p.string().length(128),
    description: p.string().length(512).nullable(),
    builtin: p.boolean().default(false),
    createdAt: p.datetime().onCreate(() => new Date()),
  },
});

export class Group extends GroupSchema.class {}
GroupSchema.setClass(Group);
