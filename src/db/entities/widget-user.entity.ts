/**
 * Purpose: MikroORM entity for who sees a widget, for one user (allow, or write to also change data).
 * Responsibilities: Define calomir_widget_user, unique per (widget, user).
 * Public APIs: WidgetUser, WidgetUserSchema
 * Dependencies: @mikro-orm/core defineEntity, ./widget.entity, ./user.entity, ./widget-group.entity (rule type)
 * Notes: Counts like one more group of the user's. Deleting the user deletes it.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import type { WidgetGroupRule } from "./widget-group.entity.js";
import { User } from "./user.entity.js";
import { Widget } from "./widget.entity.js";

export const WidgetUserSchema = defineEntity({
  name: "WidgetUser",
  tableName: "calomir_widget_user",
  uniques: [{ properties: ["widget", "user"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    widget: () => p.manyToOne(Widget).mapToPk().deleteRule("cascade"),
    user: () => p.manyToOne(User).mapToPk().deleteRule("cascade").index(),
    rule: p.string().length(8).$type<WidgetGroupRule>(),
    /** May also add their own sources (personal services), where the manifest allows them. Never Guest. */
    sources: p.boolean().default(false),
  },
});

export class WidgetUser extends WidgetUserSchema.class {}
WidgetUserSchema.setClass(WidgetUser);
