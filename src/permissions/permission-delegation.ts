/**
 * Purpose: "You can only give what you hold": limits what admins below Full administrator can hand out.
 * Responsibilities: Work out every permission a group carries (its own grants plus inherited ones), and refuse
 *                   a change unless the acting user holds every permission it would hand out or touch.
 * Public APIs: permissionsCarriedBy, permissionsHeldBy, missingPermissions, assertActorHolds, assertMayManageUser
 * Dependencies: ../db, ../errors/app-errors, ./group-graph, ./effective-permissions, ./permission-catalog
 * Notes: Applied to granting and revoking a permission, adding or removing a member, adding or removing
 *        inheritance, deleting a group, mapping a sign-in provider's group to a dashboard group, and to every change
 *        to a user (edit, disable, delete, password, two-factor, linking, merging): changing someone needs every
 *        permission they hold, so a helper can't take over or lock out someone above them. Read inside the caller's
 *        transaction (after the authz lock) where there is one, so the check sees the graph the change applies to.
 *        Full administrators hold everything.
 */
import type { Em } from "../db/database-handle.js";
import { GroupEdge, GroupMember, GroupPermission } from "../db/entities/index.js";
import { ForbiddenError } from "../errors/app-errors.js";
import { EffectivePermissions } from "./effective-permissions.js";
import { GroupGraph } from "./group-graph.js";
import { isKnownPermission, PERMISSION_CATALOG } from "./permission-catalog.js";

/** Every permission members of the group get: its own grants and those of every group it inherits from. */
export async function permissionsCarriedBy(em: Em, groupId: string): Promise<Set<string>> {
  const groups = new GroupGraph(await em.find(GroupEdge, {})).inheritedBy([groupId]);
  const grants = await em.find(GroupPermission, { group: { $in: [...groups] } });
  return new Set(grants.map((grant) => grant.permission));
}

/** The permissions in `needed` that `actor` doesn't hold (unknown names are ignored), sorted. */
export function missingPermissions(actor: EffectivePermissions, needed: Iterable<string>): string[] {
  return [...new Set(needed)].filter((permission) => isKnownPermission(permission) && !actor.has(permission)).sort();
}

/** Throws unless `actor` holds every permission in `needed`. `doing` completes "You can only … ". */
export function assertActorHolds(actor: EffectivePermissions, needed: Iterable<string>, doing: string): void {
  const missing = missingPermissions(actor, needed);
  if (missing.length > 0) {
    const names = missing.map((permission) => {
      const title = PERMISSION_CATALOG.find((entry) => entry.name === permission)?.title ?? permission;
      return `${title} (${permission})`;
    });
    throw new ForbiddenError(`You can only ${doing} permissions you hold yourself. You don't have: ${names.join(", ")}.`);
  }
}

/** Every permission a user holds through their groups (refinements without their parent left out). */
export async function permissionsHeldBy(em: Em, userId: string): Promise<string[]> {
  const direct = (await em.find(GroupMember, { user: userId })).map((member) => member.group);
  const groups = new GroupGraph(await em.find(GroupEdge, {})).inheritedBy(direct);
  const grants = await em.find(GroupPermission, { group: { $in: [...groups] } });
  return new EffectivePermissions(grants.map((grant) => grant.permission)).list();
}

/** Throws unless `actor` holds every permission each of the users holds. */
export async function assertMayManageUser(em: Em, actor: EffectivePermissions, userIds: Iterable<string>): Promise<void> {
  for (const userId of new Set(userIds)) {
    assertActorHolds(actor, await permissionsHeldBy(em, userId), "change users holding");
  }
}
