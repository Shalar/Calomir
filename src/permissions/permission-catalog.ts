/**
 * Purpose: Lists every permission the dashboard core checks.
 * Responsibilities: Give permission strings one name each, so routes and grants can't drift apart.
 * Public APIs: Permissions, PermissionName, isKnownPermission
 * Dependencies: none
 * Notes: `system.admin` implies every other permission. Widgets add their own names in stage 5.
 */
export const Permissions = {
  systemAdmin: "system.admin",
  usersManage: "users.manage",
  groupsManage: "groups.manage",
  auditRead: "audit.read",
  settingsManage: "settings.manage",
} as const;

export type PermissionName = (typeof Permissions)[keyof typeof Permissions];

const known = new Set<string>(Object.values(Permissions));

export function isKnownPermission(value: string): value is PermissionName {
  return known.has(value);
}
