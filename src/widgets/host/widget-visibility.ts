/**
 * Purpose: Decides whether a principal sees a widget, and which scopes their groups allow.
 * Responsibilities: Apply a widget's rules (enabled, then allowed groups) to a principal's
 *                   groups; say whether they may also change data (a write group, never a guest); collect the scopes
 *                   granted to any of those groups.
 * Public APIs: isWidgetVisible, canWrite, allowedScopes, WidgetRules
 * Dependencies: none
 * Notes: `groups` includes inherited groups, so a rule on a parent group covers groups inheriting from it. A widget
 *        with no allowed groups is visible to nobody. Guests are in the guest group
 *        only. Pure functions.
 */
export interface WidgetRules {
  readonly enabled: boolean;
  readonly allowGroups: readonly string[];
  readonly writeGroups: readonly string[];
}

export function isWidgetVisible(rules: WidgetRules, groups: ReadonlySet<string>): boolean {
  return rules.enabled && rules.allowGroups.some((group) => groups.has(group));
}

/** Whether a principal who sees the widget may also use its actions that change data (never for guests). */
export function canWrite(rules: WidgetRules, groups: ReadonlySet<string>, isGuest: boolean): boolean {
  return !isGuest && isWidgetVisible(rules, groups) && rules.writeGroups.some((group) => groups.has(group));
}

/** Scopes granted to any of `groups` by a widget's scope rules. */
export function allowedScopes(rules: readonly { readonly groupId: string; readonly scope: string }[], groups: ReadonlySet<string>): Set<string> {
  return new Set(rules.filter((rule) => groups.has(rule.groupId)).map((rule) => rule.scope));
}
