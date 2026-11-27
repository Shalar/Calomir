/**
 * Purpose: Changes the permission graph safely.
 * Responsibilities: Add and remove inheritance edges in a serialized transaction, rejecting self-edges
 *                   and cycles, and bump the authz version so caches refresh.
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
import { GroupGraph } from "./group-graph.js";

@Injectable()
export class GroupGraphService {
  private readonly version = new AuthzVersion();

  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async addEdge(childId: string, parentId: string): Promise<void> {
    await this.database.fork().transactional(async (em) => {
      await this.version.bumpLocked(em);
      const found = await em.count(Group, { id: { $in: [childId, parentId] } });
      if (found !== (childId === parentId ? 1 : 2)) {
        throw new NotFoundError("Group not found.");
      }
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

  public async removeEdge(childId: string, parentId: string): Promise<void> {
    await this.database.fork().transactional(async (em) => {
      await this.version.bumpLocked(em);
      await em.nativeDelete(GroupEdge, { child: childId, parent: parentId });
    });
  }
}
