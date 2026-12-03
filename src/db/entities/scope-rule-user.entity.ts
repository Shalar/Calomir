/**
 * Purpose: MikroORM entity for a widget data filter rule for one user: they see this scope (e.g. a Sonarr tag).
 * Responsibilities: Define calomir_scope_rule_user, unique per (widget, user, scope).
 * Public APIs: ScopeRuleUser, ScopeRuleUserSchema
 * Dependencies: @mikro-orm/core defineEntity, ./widget.entity, ./user.entity
 * Notes: Combines with the rules of the user's groups exactly as several groups' rules combine. Deleting the user
 *        deletes it.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { User } from "./user.entity.js";
import { Widget } from "./widget.entity.js";

export const ScopeRuleUserSchema = defineEntity({
  name: "ScopeRuleUser",
  tableName: "calomir_scope_rule_user",
  uniques: [{ properties: ["widget", "user", "scope"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    widget: () => p.manyToOne(Widget).mapToPk().deleteRule("cascade").index(),
    user: () => p.manyToOne(User).mapToPk().deleteRule("cascade").index(),
    scope: p.string().length(160),
  },
});

export class ScopeRuleUser extends ScopeRuleUserSchema.class {}
ScopeRuleUserSchema.setClass(ScopeRuleUser);
