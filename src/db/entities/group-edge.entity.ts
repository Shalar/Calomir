/**
 * Purpose: MikroORM entity for one edge in the permission graph.
 * Responsibilities: Define calomir_group_edge: `child` inherits every permission of `parent`.
 * Public APIs: GroupEdge, GroupEdgeSchema
 * Dependencies: @mikro-orm/core defineEntity, ./group.entity
 * Notes: The graph must stay acyclic; GroupGraphService checks that inside a serialized transaction.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { Group } from "./group.entity.js";

export const GroupEdgeSchema = defineEntity({
  name: "GroupEdge",
  tableName: "calomir_group_edge",
  uniques: [{ properties: ["child", "parent"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    child: () => p.manyToOne(Group).mapToPk().deleteRule("cascade"),
    parent: () => p.manyToOne(Group).mapToPk().deleteRule("cascade").index(),
  },
});

export class GroupEdge extends GroupEdgeSchema.class {}
GroupEdgeSchema.setClass(GroupEdge);
