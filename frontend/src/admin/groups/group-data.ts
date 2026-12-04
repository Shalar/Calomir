/**
 * Purpose: Data and graph helpers for the Groups screen.
 * Responsibilities: Load everything the screen shows (groups, the permission catalog, and, when the viewer
 *                   may see them, users and password policies), and answer graph questions client-side:
 *                   ancestors, groups that inherit from a group, and where an inherited permission comes from.
 * Public APIs: GroupsData, loadGroupsData, ancestorsOf, inheritorsOf, permissionSources, groupName, carriedBy,
 *              viewerHolds, permissionTitle, permissionDescription
 * Dependencies: ../../i18n/i18n, ../../api/http, ../../app/types
 * Notes: Optional parts load as undefined when the viewer lacks the permission; the server is the authority.
 */
import { getJson } from "../../api/http.js";
import { i18n } from "../../i18n/i18n.js";
import type { GroupSummary, PasswordPolicy, PermissionInfo, UserView } from "../../app/types.js";

export interface GroupsData {
  readonly groups: readonly GroupSummary[];
  readonly permissions: readonly PermissionInfo[];
  /** Undefined without users.manage. */
  readonly users: readonly UserView[] | undefined;
  /** Group policies by group id; undefined without settings.manage. */
  readonly policies: ReadonlyMap<string, PasswordPolicy> | undefined;
  readonly defaultPolicy: PasswordPolicy | undefined;
  /** Whether the experimental Graph view is switched on (CALOMIR_EXPERIMENTAL_GROUP_GRAPH). */
  readonly graphEnabled: boolean;
}

export async function loadGroupsData(): Promise<GroupsData> {
  const [groups, permissions, users, policies, defaultPolicy, graph] = await Promise.all([
    getJson<GroupSummary[]>("/api/admin/groups"),
    getJson<PermissionInfo[]>("/api/admin/permissions"),
    getJson<UserView[]>("/api/admin/users").catch(() => undefined),
    getJson<{ groupId: string; policy: PasswordPolicy }[]>("/api/admin/password-policy/groups").catch(() => undefined),
    getJson<PasswordPolicy>("/api/admin/password-policy").catch(() => undefined),
    getJson<{ enabled: boolean }>("/api/admin/group-graph"),
  ]);
  return {
    groups, permissions, users, defaultPolicy, graphEnabled: graph.enabled,
    policies: policies === undefined ? undefined : new Map(policies.map((entry) => [entry.groupId, entry.policy])),
  };
}

export function groupName(data: GroupsData, id: string): string {
  return data.groups.find((group) => group.id === id)?.name ?? "(deleted group)";
}

/** Every group `id` inherits from, nearest first (not including itself). */
export function ancestorsOf(data: GroupsData, id: string): string[] {
  const seen = new Set<string>([id]);
  const order: string[] = [];
  const queue = [...(data.groups.find((group) => group.id === id)?.parents ?? [])];
  for (const next of queue) {
    if (!seen.has(next)) {
      seen.add(next);
      order.push(next);
      queue.push(...(data.groups.find((group) => group.id === next)?.parents ?? []));
    }
  }
  return order;
}

/** Groups that list `id` as a direct parent. */
export function inheritorsOf(data: GroupsData, id: string): GroupSummary[] {
  return data.groups.filter((group) => group.parents.includes(id));
}

/** For each permission the group gets from an ancestor: the ancestors that grant it (nearest first). */
export function permissionSources(data: GroupsData, id: string): Map<string, string[]> {
  const sources = new Map<string, string[]>();
  for (const ancestor of ancestorsOf(data, id)) {
    for (const permission of data.groups.find((group) => group.id === ancestor)?.permissions ?? []) {
      sources.set(permission, [...(sources.get(permission) ?? []), ancestor]);
    }
  }
  return sources;
}

/** Every permission members of `id` get: its own grants plus inherited ones. */
export function carriedBy(data: GroupsData, id: string): Set<string> {
  const own = data.groups.find((group) => group.id === id)?.permissions ?? [];
  return new Set([...own, ...permissionSources(data, id).keys()]);
}

/** The viewer can hand out (or take away) these permissions: all of them for a full administrator. */
export function viewerHolds(held: readonly string[], permissions: Iterable<string>): boolean {
  return held.includes("system.admin") || [...permissions].every((permission) => held.includes(permission));
}

/** The permission's text in the interface language: from the catalogs, else the server's English. */
function permissionText(permission: PermissionInfo, part: "title" | "description"): string {
  const key = `permissions.${permission.name.replace(/\./g, "_")}.${part}`;
  const translate = i18n.t as unknown as (key: string) => string;
  return i18n.exists(key) ? translate(key) : permission[part];
}

export function permissionTitle(permission: PermissionInfo): string {
  return permissionText(permission, "title");
}

export function permissionDescription(permission: PermissionInfo): string {
  return permissionText(permission, "description");
}
