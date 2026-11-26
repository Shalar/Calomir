/**
 * Purpose: Computes a principal's effective permissions from group grants.
 * Responsibilities: Union the permissions of the guest group and of every group the user belongs to.
 * Public APIs: PermissionResolver
 * Dependencies: @mikro-orm/core, ../db, ../system/builtin-groups, ./effective-permissions, ./principal
 * Notes: Stage 1 reads direct grants only. Stage 2 adds DAG inheritance and caching behind the same method.
 */
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { Group, GroupMember, GroupPermission } from "../db/entities/index.js";
import { BUILTIN_GROUP_KEYS } from "../system/builtin-groups.js";
import { EffectivePermissions } from "./effective-permissions.js";
import type { Principal } from "./principal.js";

@Injectable()
export class PermissionResolver {
  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async effectiveFor(principal: Principal): Promise<EffectivePermissions> {
    const em = this.database.fork();
    const guest = await em.findOneOrFail(Group, { key: BUILTIN_GROUP_KEYS.guest });
    const groupIds = new Set<string>([guest.id]);
    if (principal.kind === "user") {
      const memberships = await em.find(GroupMember, { user: principal.userId });
      for (const membership of memberships) {
        groupIds.add(membership.group);
      }
    }
    const grants = await em.find(GroupPermission, { group: { $in: [...groupIds] } });
    return new EffectivePermissions(grants.map((grant) => grant.permission));
  }
}
