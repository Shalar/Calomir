/**
 * Purpose: Lists every permission the dashboard core checks, with a plain-language description.
 * Responsibilities: Give permission strings one name each, so routes and grants can't drift apart, and
 *                   describe what each one allows (shown in the Groups screen and docs/permissions.md).
 * Public APIs: Permissions, PermissionName, PERMISSION_CATALOG, PermissionInfo, isKnownPermission, parentOf,
 *              grantedWith, refinementsOf
 * Dependencies: none
 * Notes: `system.admin` implies every other permission. A refinement (e.g. users.manage.passwords) only counts
 *        together with its parent (users.manage).
 *        Keep docs/permissions.md in step with this list.
 */
export const Permissions = {
  systemAdmin: "system.admin",
  usersManage: "users.manage",
  usersManagePasswords: "users.manage.passwords",
  groupsManage: "groups.manage",
  auditRead: "audit.read",
  settingsManage: "settings.manage",
  menuManage: "menu.manage",
  menuStatus: "menu.status",
  appearanceManage: "appearance.manage",
  widgetsManage: "widgets.manage",
  secretsManage: "secrets.manage",
  iconsManage: "icons.manage",
} as const;

export type PermissionName = (typeof Permissions)[keyof typeof Permissions];

export interface PermissionInfo {
  readonly name: PermissionName;
  readonly title: string;
  readonly description: string;
  /**
   * A refinement of another permission: it only counts together with its parent, is shown under it, and is
   * revoked with it.
   */
  readonly parent?: PermissionName;
  /** Granted automatically when its parent is granted (it can then be removed on its own). */
  readonly grantedWithParent?: boolean;
}

export const PERMISSION_CATALOG: readonly PermissionInfo[] = [
  {
    name: Permissions.systemAdmin,
    title: "Full administrator",
    description: "Everything below, and anything added later. Members of the built-in Administrators group have it.",
  },
  {
    name: Permissions.usersManage,
    title: "Manage users",
    description: "List users; create local accounts; change local users' names and emails; disable or delete users; link and unlink single sign-on accounts.",
  },
  {
    name: Permissions.usersManagePasswords,
    title: "Reset passwords and two-factor sign-in",
    description: "Set a new password for another user, or turn off their two-factor sign-in. Whoever can do this can sign in as those users, so it comes with Manage users by default but can be removed from it.",
    parent: Permissions.usersManage,
    grantedWithParent: true,
  },
  {
    name: Permissions.groupsManage,
    title: "Manage groups",
    description: "Create, rename and delete groups; set what they inherit; grant and revoke permissions; add and remove local members; explain a user's access. Only permissions you hold yourself can be handed out or revoked.",
  },
  {
    name: Permissions.settingsManage,
    title: "Manage system settings",
    description: "Choose the identity mode (local, single sign-on, or both); add, edit and remove sign-in providers and their group mappings; set password policies; schedule, switch off and run background jobs; set up email; add and remove package repositories (which decides whose widgets and themes can be installed from them).",
  },
  {
    name: Permissions.menuManage,
    title: "Manage the menu",
    description: "Add, edit, reorder and delete menu folders and items, and choose which groups see each item.",
  },
  {
    name: Permissions.menuStatus,
    title: "See app status",
    description: "See on menu icons whether each app the viewer has answers (a green badge) or not (red), and choose for themselves whether to show it. Calomir checks each app that has a ping address, from the server.",
  },
  {
    name: Permissions.appearanceManage,
    title: "Manage appearance",
    description: "Set the instance name and logo, choose the default theme and mode, and install, replace and remove themes, from files or package repositories. Users still pick their own theme.",
  },
  {
    name: Permissions.widgetsManage,
    title: "Manage widgets",
    description: "Upload, approve and remove widget packages, and install them from package repositories; add, edit, reorder and remove the widgets on Home; choose which groups see each widget and which data (such as which Sonarr tags) each group sees; point widgets at secrets by name (never seeing their values).",
  },
  {
    name: Permissions.secretsManage,
    title: "Manage secrets",
    description: "Add the secrets widgets use (API keys, logins and addresses), each tested before it's saved, in Settings → Widgets → Secrets or in a widget's settings; replace and delete them, and choose the addresses each secret may be sent to. Values are write-only: nobody can read them back.",
  },
  {
    name: Permissions.iconsManage,
    title: "Manage icons",
    description: "Upload, replace, rename and delete the instance's own icons (custom-<name>), which menu entries can use. Using an existing icon in a menu entry only needs Manage the menu.",
  },
  {
    name: Permissions.auditRead,
    title: "Read the audit log",
    description: "See who changed what and when, including sign-in failures.",
  },
];

const known = new Set<string>(Object.values(Permissions));

/** The parent of a refinement permission, if it is one. */
export function parentOf(permission: string): PermissionName | undefined {
  return PERMISSION_CATALOG.find((entry) => entry.name === permission)?.parent;
}

/** Refinements granted automatically with `permission`. */
export function grantedWith(permission: string): PermissionName[] {
  return PERMISSION_CATALOG.filter((entry) => entry.parent === permission && entry.grantedWithParent === true).map((entry) => entry.name);
}

/** Every refinement of `permission` (removed together with it). */
export function refinementsOf(permission: string): PermissionName[] {
  return PERMISSION_CATALOG.filter((entry) => entry.parent === permission).map((entry) => entry.name);
}

export function isKnownPermission(value: string): value is PermissionName {
  return known.has(value);
}
