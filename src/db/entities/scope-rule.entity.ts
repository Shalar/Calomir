/**
 * Purpose: MikroORM entity mapping groups to a widget's scopes (what part of a service's data they may see).
 * Responsibilities: Define calomir_scope_rule: one row per widget, group and scope.
 * Public APIs: ScopeRule, ScopeRuleSchema
 * Dependencies: @mikro-orm/core defineEntity, ./widget.entity, ./group.entity
 * Notes: Scopes are strings each widget type defines; the calendar uses "<connectionId>:tag:<tagId>" and
 *        "<connectionId>:untagged". Data no scope allows is hidden. Rows go with the widget or the group.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { Group } from "./group.entity.js";
import { Widget } from "./widget.entity.js";

export const ScopeRuleSchema = defineEntity({
  name: "ScopeRule",
  tableName: "calomir_scope_rule",
  uniques: [{ properties: ["widget", "group", "scope"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    widget: () => p.manyToOne(Widget).mapToPk().deleteRule("cascade").index(),
    group: () => p.manyToOne(Group).mapToPk().deleteRule("cascade").index(),
    scope: p.string().length(160),
  },
});

export class ScopeRule extends ScopeRuleSchema.class {}
ScopeRuleSchema.setClass(ScopeRule);
