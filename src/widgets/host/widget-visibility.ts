/**
 * Purpose: Decides whether a principal sees a widget, and which scopes their data filter rules allow.
 * Responsibilities: Apply a widget's rules (enabled, then allowed groups and users) to a principal's audience; say
 *                   whether they may also change data (a write group or user, never a guest); collect the scopes
 *                   each of their groups (or they themselves) is granted.
 * Public APIs: isWidgetVisible, canWrite, canAddSources, grantSets, WidgetRules, ScopeTarget
 * Dependencies: none
 * Notes: The audience (PermissionResolver.audienceOf) holds the principal's groups, inherited ones included, plus
 *        their own user id, so a rule naming a user counts like one more group of theirs. A widget with no allowed
 *        groups or users is visible to nobody. Guests are in the guest group only. Pure functions.
 */
export interface WidgetRules {
  readonly enabled: boolean;
  readonly allowGroups: readonly string[];
  readonly writeGroups: readonly string[];
  /** Individual users who see it, and those who may also change data. */
  readonly allowUsers: readonly string[];
  readonly writeUsers: readonly string[];
  /** Groups and individual users who may also add their own sources (never Guest). */
  readonly sourceGroups: readonly string[];
  readonly sourceUsers: readonly string[];
}

export function isWidgetVisible(rules: WidgetRules, audience: ReadonlySet<string>): boolean {
  return rules.enabled && [...rules.allowGroups, ...rules.allowUsers].some((target) => audience.has(target));
}

/** Whether a principal who sees the widget may also use its actions that change data (never for guests). */
export function canWrite(rules: WidgetRules, audience: ReadonlySet<string>, isGuest: boolean): boolean {
  return !isGuest && isWidgetVisible(rules, audience) && [...rules.writeGroups, ...rules.writeUsers].some((target) => audience.has(target));
}

/** Whether a signed-in principal who sees the widget may also add their own sources (never guests). */
export function canAddSources(rules: WidgetRules, audience: ReadonlySet<string>, isGuest: boolean): boolean {
  return !isGuest && isWidgetVisible(rules, audience) && [...rules.sourceGroups, ...rules.sourceUsers].some((target) => audience.has(target));
}

/** A data filter rule names a group or a single user. */
export type ScopeTarget = { readonly groupId: string; readonly userId?: undefined } | { readonly userId: string; readonly groupId?: undefined };

/**
 * The scopes a widget's data filter rules grant `audience`, one set per group (or the person) with rules: each set is
 * judged on its own, so two groups' rules never combine into more than either allows.
 */
export function grantSets(rules: readonly (ScopeTarget & { readonly scope: string })[], audience: ReadonlySet<string>): Set<string>[] {
  const sets = new Map<string, Set<string>>();
  for (const rule of rules) {
    const target = rule.groupId ?? rule.userId;
    if (audience.has(target)) {
      sets.set(target, (sets.get(target) ?? new Set<string>()).add(rule.scope));
    }
  }
  return [...sets.values()];
}
