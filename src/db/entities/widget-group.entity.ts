/**
 * Purpose: MikroORM entity for a widget's allowed and denied groups.
 * Responsibilities: Define calomir_widget_group: one row per widget and group, with the rule (allow = read only,
 *                   write = may also change data). Groups without a row don't see it.
 * Public APIs: WidgetGroup, WidgetGroupSchema, WidgetGroupRule
 * Dependencies: @mikro-orm/core defineEntity, ./widget.entity, ./group.entity
 * Notes: A member of an allowed group (inherited groups included) sees the widget; nobody else does. Rows go when the
 *        widget or the group is deleted.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { Group } from "./group.entity.js";
import { Widget } from "./widget.entity.js";

/** "allow": may see the widget (read only). "write": may see it and use its actions that change data. */
export type WidgetGroupRule = "allow" | "write";

export const WidgetGroupSchema = defineEntity({
  name: "WidgetGroup",
  tableName: "calomir_widget_group",
  uniques: [{ properties: ["widget", "group"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    widget: () => p.manyToOne(Widget).mapToPk().deleteRule("cascade"),
    group: () => p.manyToOne(Group).mapToPk().deleteRule("cascade").index(),
    rule: p.string().length(8).$type<WidgetGroupRule>(),
    /** May also add their own sources (personal services), where the manifest allows them. Never Guest. */
    sources: p.boolean().default(false),
  },
});

export class WidgetGroup extends WidgetGroupSchema.class {}
WidgetGroupSchema.setClass(WidgetGroup);
