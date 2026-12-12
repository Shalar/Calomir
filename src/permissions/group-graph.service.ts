/**
 * Purpose: Changes the permission graph safely.
 * Responsibilities: Add and remove inheritance edges in a serialized transaction, rejecting self-edges
 *                   cycles and any edge touching Guest, and bump the authz version so caches refresh. Adding or
 *                   removing an edge needs everything the parent carries; removing one can't leave no Full administrator.
 * Public APIs: GroupGraphService
 * Dependencies: @nestjs/common, ../db, ./group-graph, ./authz-version
 * Notes: The cycle check reads the edges after taking the version-row lock, so two concurrent edits
 *        that would form a cycle together can't both succeed.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { Group, GroupEdge } from "../db/entities/index.js";
import { ConflictError, NotFoundError } from "../errors/app-errors.js";
import { AuthzVersion } from "./authz-version.js";
import { BUILTIN_GROUP_KEYS } from "../system/builtin-groups.js";
import type { EffectivePermissions } from "./effective-permissions.js";
import { GroupGraph } from "./group-graph.js";
import { assertAdministratorRemains } from "./last-admin.js";
import { assertActorHolds, permissionsCarriedBy } from "./permission-delegation.js";

@Injectable()
export class GroupGraphService {
  private readonly version = new AuthzVersion();

  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  /** Makes child inherit from parent. The actor must hold everything the parent carries. */
  public async addEdge(childId: string, parentId: string, actor: EffectivePermissions): Promise<void> {
    await this.database.fork().transactional(async (em) => {
      await this.version.bumpLocked(em);
      const found = await em.find(Group, { id: { $in: [childId, parentId] } });
      if (found.length !== (childId === parentId ? 1 : 2)) {
        throw new NotFoundError("Group not found.");
      }
      if (found.some((group) => group.key === BUILTIN_GROUP_KEYS.guest)) {
        throw new ConflictError("Guest stands apart: it applies only to signed-out visitors, so it can't inherit or be inherited.");
      }
      assertActorHolds(actor, await permissionsCarriedBy(em, parentId), "pass on");
      const edges = await em.find(GroupEdge, {});
      if (edges.some((edge) => edge.child === childId && edge.parent === parentId)) {
        return;
      }
      if (new GroupGraph(edges).wouldCreateCycle(childId, parentId)) {
        throw new ConflictError(childId === parentId ? "A group can't inherit from itself." : "That would make a group inherit from itself through other groups.");
      }
      await em.insert(GroupEdge, { id: randomUUID(), child: childId, parent: parentId });
    });
  }

  /** Stops child inheriting from parent. Like adding, the actor must hold everything the parent carries. */
  public async removeEdge(childId: string, parentId: string, actor: EffectivePermissions): Promise<void> {
    await this.database.fork().transactional(async (em) => {
      await this.version.bumpLocked(em);
      assertActorHolds(actor, await permissionsCarriedBy(em, parentId), "take away");
      await em.nativeDelete(GroupEdge, { child: childId, parent: parentId });
      await assertAdministratorRemains(em);
    });
  }
}
