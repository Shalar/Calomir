/**
 * Purpose: Keeps at least one enabled Full administrator on the instance.
 * Responsibilities: After a change that can take system.admin away (removing a member or an inheritance link,
 *                   revoking a permission, deleting a group, disabling, deleting or merging a user), refuse it if no
 *                   enabled user would still hold system.admin.
 * Public APIs: assertAdministratorRemains
 * Dependencies: ../db, ../errors/app-errors, ./group-graph, ./permission-catalog
 * Notes: Call it inside the change's transaction, after the change and after the authz lock, so it sees the result
 *        and two concurrent changes can't each leave the other's admin as the last one. Sign-in provider syncs don't
 *        call it: a membership the provider owns changes at the provider, so a local Full administrator is worth
 *        keeping (the host-side `recover` command signs in an existing administrator; it can't make one).
 */
import type { Em } from "../db/database-handle.js";
import { GroupEdge, GroupMember, GroupPermission, User } from "../db/entities/index.js";
import { ConflictError } from "../errors/app-errors.js";
import { GroupGraph } from "./group-graph.js";
import { Permissions } from "./permission-catalog.js";

/** Throws unless an enabled user still holds system.admin. */
export async function assertAdministratorRemains(em: Em): Promise<void> {
  const adminGroups = new Set((await em.find(GroupPermission, { permission: Permissions.systemAdmin })).map((grant) => grant.group));
  if (adminGroups.size > 0) {
    const graph = new GroupGraph(await em.find(GroupEdge, {}));
    const enabled = new Set((await em.find(User, { disabled: false }, { fields: ["id"] })).map((user) => user.id));
    const members = (await em.find(GroupMember, {})).filter((member) => enabled.has(member.user));
    const grantsAdmin = new Map<string, boolean>();
    for (const member of members) {
      let admin = grantsAdmin.get(member.group);
      if (admin === undefined) {
        admin = [...graph.inheritedBy([member.group])].some((group) => adminGroups.has(group));
        grantsAdmin.set(member.group, admin);
      }
      if (admin) {
        return;
      }
    }
  }
  throw new ConflictError("This would leave no Full administrator. Make someone else a Full administrator first.");
}
