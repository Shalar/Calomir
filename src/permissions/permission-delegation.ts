/**
 * Purpose: "You can only give what you hold": limits what admins below Full administrator can hand out.
 * Responsibilities: Work out every permission a group carries (its own grants plus inherited ones), and refuse
 *                   a change unless the acting user holds every permission it would hand out or touch.
 * Public APIs: permissionsCarriedBy, assertActorHolds
 * Dependencies: ../db, ../errors/app-errors, ./group-graph, ./effective-permissions, ./permission-catalog
 * Notes: Applied to granting and revoking a permission, adding a member, adding inheritance, deleting a group,
 *        and mapping a sign-in provider's group to a dashboard group. Removing a member or an inheritance link
 *        only takes access away, so it isn't limited. Read inside the caller's transaction (after the authz
 *        lock), so the check sees the graph the change applies to. Full administrators hold everything.
 */
import type { Em } from "../db/database-handle.js";
import { GroupEdge, GroupPermission } from "../db/entities/index.js";
import { ForbiddenError } from "../errors/app-errors.js";
import type { EffectivePermissions } from "./effective-permissions.js";
import { GroupGraph } from "./group-graph.js";
import { isKnownPermission, PERMISSION_CATALOG } from "./permission-catalog.js";

/** Every permission members of the group get: its own grants and those of every group it inherits from. */
export async function permissionsCarriedBy(em: Em, groupId: string): Promise<Set<string>> {
  const groups = new GroupGraph(await em.find(GroupEdge, {})).inheritedBy([groupId]);
  const grants = await em.find(GroupPermission, { group: { $in: [...groups] } });
  return new Set(grants.map((grant) => grant.permission));
}

/** Throws unless `actor` holds every permission in `needed`. `doing` completes "You can only … ". */
export function assertActorHolds(actor: EffectivePermissions, needed: Iterable<string>, doing: string): void {
  const missing = [...new Set(needed)].filter((permission) => isKnownPermission(permission) && !actor.has(permission));
  if (missing.length > 0) {
    const names = missing.map((permission) => {
      const title = PERMISSION_CATALOG.find((entry) => entry.name === permission)?.title ?? permission;
      return `${title} (${permission})`;
    });
    throw new ForbiddenError(`You can only ${doing} permissions you hold yourself. You don't have: ${names.join(", ")}.`);
  }
}
