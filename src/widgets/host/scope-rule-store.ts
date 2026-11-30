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
import { Group, ScopeRule } from "../../db/entities/index.js";
import { InvalidInputError } from "../../errors/app-errors.js";
import { allowedScopes } from "./widget-visibility.js";

export interface ScopeRuleView {
  readonly groupId: string;
  readonly scope: string;
}

@Injectable()
export class ScopeRuleStore {
  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async rulesFor(widgetId: string): Promise<ScopeRuleView[]> {
    const rules = await this.database.fork().find(ScopeRule, { widget: widgetId });
    return rules.map((rule) => ({ groupId: rule.group, scope: rule.scope }));
  }

  public async scopesFor(widgetId: string, groups: ReadonlySet<string>): Promise<Set<string>> {
    return allowedScopes(await this.rulesFor(widgetId), groups);
  }

  /** Replaces all of a widget's rules, inside the caller's transaction. Every group must exist. */
  public async replace(em: Em, widgetId: string, rules: readonly ScopeRuleView[]): Promise<void> {
    const unique = [...new Map(rules.map((rule) => [`${rule.groupId}|${rule.scope}`, rule])).values()];
    const groupIds = [...new Set(unique.map((rule) => rule.groupId))];
    if (groupIds.length > 0 && (await em.count(Group, { id: { $in: groupIds } })) !== groupIds.length) {
      throw new InvalidInputError("A scope rule names a group that doesn't exist.");
    }
    await em.nativeDelete(ScopeRule, { widget: widgetId });
    for (const rule of unique) {
      await em.insert(ScopeRule, { id: randomUUID(), widget: widgetId, group: rule.groupId, scope: rule.scope });
    }
  }
}
