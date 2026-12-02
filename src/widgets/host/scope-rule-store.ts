/**
 * Purpose: Which groups may see which parts (scopes) of a widget's data.
 * Responsibilities: Read a widget's rules, replace them, and give the scopes a set of groups is granted.
 * Public APIs: ScopeRuleStore, ScopeRuleView
 * Dependencies: @nestjs/common, ../../db, ./widget-visibility
 * Notes: Scopes are opaque strings the widget type defines (the calendar: one per service tag, plus "no tag").
 *        Data no granted scope allows is hidden, so a widget with no rules shows nothing scoped.
 */
import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { DatabaseHandle, type Em } from "../../db/database-handle.js";
import { Group, ScopeRule, ScopeRuleUser, User } from "../../db/entities/index.js";
import { InvalidInputError } from "../../errors/app-errors.js";
import { allowedScopes, type ScopeTarget } from "./widget-visibility.js";

/** A data filter rule: a group, or a single user, sees this scope. */
export type ScopeRuleView = ScopeTarget & { readonly scope: string };

@Injectable()
export class ScopeRuleStore {
  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async rulesFor(widgetId: string): Promise<ScopeRuleView[]> {
    const em = this.database.fork();
    const [rules, userRules] = await Promise.all([em.find(ScopeRule, { widget: widgetId }), em.find(ScopeRuleUser, { widget: widgetId })]);
    return [...rules.map((rule) => ({ groupId: rule.group, scope: rule.scope })), ...userRules.map((rule) => ({ userId: rule.user, scope: rule.scope }))];
  }

  /** `audience`: the viewer's groups plus their own user id. */
  public async scopesFor(widgetId: string, audience: ReadonlySet<string>): Promise<Set<string>> {
    return allowedScopes(await this.rulesFor(widgetId), audience);
  }

  /** Replaces all of a widget's rules, inside the caller's transaction. Every group must exist. */
  public async replace(em: Em, widgetId: string, rules: readonly ScopeRuleView[]): Promise<void> {
    const distinct = (targets: readonly { target: string; scope: string }[]): { target: string; scope: string }[] =>
      [...new Map(targets.map((rule) => [`${rule.target}|${rule.scope}`, rule])).values()];
    const groupRules = distinct(rules.flatMap((rule) => (rule.groupId === undefined ? [] : [{ target: rule.groupId, scope: rule.scope }])));
    const userRules = distinct(rules.flatMap((rule) => (rule.userId === undefined ? [] : [{ target: rule.userId, scope: rule.scope }])));
    const groupIds = [...new Set(groupRules.map((rule) => rule.target))];
    if (groupIds.length > 0 && (await em.count(Group, { id: { $in: groupIds } })) !== groupIds.length) {
      throw new InvalidInputError("A scope rule names a group that doesn't exist.");
    }
    const userIds = [...new Set(userRules.map((rule) => rule.target))];
    if (userIds.length > 0 && (await em.count(User, { id: { $in: userIds } })) !== userIds.length) {
      throw new InvalidInputError("A scope rule names a person who doesn't exist.");
    }
    await em.nativeDelete(ScopeRule, { widget: widgetId });
    await em.nativeDelete(ScopeRuleUser, { widget: widgetId });
    for (const rule of groupRules) {
      await em.insert(ScopeRule, { id: randomUUID(), widget: widgetId, group: rule.target, scope: rule.scope });
    }
    for (const rule of userRules) {
      await em.insert(ScopeRuleUser, { id: randomUUID(), widget: widgetId, user: rule.target, scope: rule.scope });
    }
  }
}
