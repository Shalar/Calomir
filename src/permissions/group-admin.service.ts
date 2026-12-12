/**
 * Purpose: Admin operations on groups: create, rename, delete, grant/revoke permissions, manage local members.
 * Responsibilities: Validate targets, protect built-in groups, keep IdP-owned memberships read-only,
 *                   and bump the authz version in the same transaction as every change.
 * Public APIs: GroupAdminService, GroupSummary
 * Dependencies: @nestjs/common, @mikro-orm/core, ../db, ./authz-version, ./permission-catalog
 * Notes: Granting system.admin is allowed only to groups an admin chooses; it is never implied by
 *        membership in a built-in group other than administrators. Granting, revoking, adding and removing
 *        members and deleting are limited to permissions the acting user holds (see permission-delegation.ts), and
 *        no change may leave the instance without an enabled Full administrator (see last-admin.ts).
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { UniqueConstraintViolationException } from "@mikro-orm/core";
import { DatabaseHandle, type Em } from "../db/database-handle.js";
import { Group, GroupEdge, GroupMember, GroupPermission, User } from "../db/entities/index.js";
import { ConflictError, InvalidInputError, NotFoundError } from "../errors/app-errors.js";
import { AuthzVersion } from "./authz-version.js";
import type { EffectivePermissions } from "./effective-permissions.js";
import { grantedWith, isKnownPermission, parentOf, refinementsOf } from "./permission-catalog.js";
import { assertAdministratorRemains } from "./last-admin.js";
import { assertActorHolds, permissionsCarriedBy } from "./permission-delegation.js";

export interface GroupSummary {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly description: string | null;
  readonly builtin: boolean;
  readonly parents: readonly string[];
  readonly permissions: readonly string[];
  readonly members: readonly { readonly userId: string; readonly source: string }[];
}

@Injectable()
export class GroupAdminService {
  private readonly version = new AuthzVersion();

  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async list(): Promise<GroupSummary[]> {
    const em = this.database.fork();
    const [groups, edges, grants, members] = await Promise.all([
      em.find(Group, {}, { orderBy: { name: "asc" } }),
      em.find(GroupEdge, {}),
      em.find(GroupPermission, {}),
      em.find(GroupMember, {}),
    ]);
    return groups.map((group) => ({
      id: group.id,
      key: group.key,
      name: group.name,
      description: group.description ?? null,
      builtin: group.builtin,
      parents: edges.filter((edge) => edge.child === group.id).map((edge) => edge.parent),
      permissions: grants.filter((grant) => grant.group === group.id).map((grant) => grant.permission).sort(),
      members: members.filter((member) => member.group === group.id).map((member) => ({ userId: member.user, source: member.source })),
    }));
  }

  public async create(key: string, name: string, description: string | undefined): Promise<string> {
    const id = randomUUID();
    try {
      await this.inTransaction(async (em) => {
        await em.insert(Group, { id, key, name, description: description ?? null, builtin: false, createdAt: new Date() });
      });
    } catch (error: unknown) {
      if (error instanceof UniqueConstraintViolationException) {
        throw new ConflictError(`A group with key "${key}" already exists.`, [{ path: "key", code: "duplicate" }]);
      }
      throw error;
    }
    return id;
  }

  public async update(groupId: string, name: string, description: string | undefined): Promise<void> {
    await this.inTransaction(async (em) => {
      await this.requireGroup(em, groupId);
      await em.nativeUpdate(Group, { id: groupId }, { name, description: description ?? null });
    });
  }

  public async delete(groupId: string, actor: EffectivePermissions): Promise<void> {
    await this.inTransaction(async (em) => {
      const group = await this.requireGroup(em, groupId);
      if (group.builtin) {
        throw new ConflictError("Built-in groups can't be deleted.");
      }
      assertActorHolds(actor, await permissionsCarriedBy(em, groupId), "delete groups carrying");
      await em.nativeDelete(Group, { id: groupId });
      await assertAdministratorRemains(em);
    });
  }

  public async grant(groupId: string, permission: string, actor: EffectivePermissions): Promise<void> {
    if (!isKnownPermission(permission)) {
      throw new InvalidInputError(`Unknown permission "${permission}".`);
    }
    assertActorHolds(actor, [permission], "grant");
    await this.inTransaction(async (em) => {
      await this.requireGroup(em, groupId);
      const parent = parentOf(permission);
      if (parent !== undefined && !(await permissionsCarriedBy(em, groupId)).has(parent)) {
        throw new ConflictError("This permission only works together with the one it refines: grant that first.");
      }
      // Refinements that come with this permission by default, as far as the actor may hand them out.
      const withIt = [permission, ...grantedWith(permission).filter((refinement) => actor.has(refinement))];
      for (const name of withIt) {
        if ((await em.count(GroupPermission, { group: groupId, permission: name })) === 0) {
          await em.insert(GroupPermission, { id: randomUUID(), group: groupId, permission: name });
        }
      }
    });
  }

  public async revoke(groupId: string, permission: string, actor: EffectivePermissions): Promise<void> {
    assertActorHolds(actor, [permission], "revoke");
    await this.inTransaction(async (em) => {
      // Refinements mean nothing without the permission they refine, so they go with it.
      await em.nativeDelete(GroupPermission, { group: groupId, permission: { $in: [permission, ...refinementsOf(permission)] } });
      await assertAdministratorRemains(em);
    });
  }

  public async addMember(groupId: string, userId: string, actor: EffectivePermissions): Promise<void> {
    await this.inTransaction(async (em) => {
      const group = await this.requireGroup(em, groupId);
      if (group.key === "guest") {
        throw new ConflictError("Guest has no members: it applies only to signed-out visitors.");
      }
      assertActorHolds(actor, await permissionsCarriedBy(em, groupId), "add members to groups carrying");
      if ((await em.count(User, { id: userId })) === 0) {
        throw new NotFoundError("User not found.");
      }
      if ((await em.count(GroupMember, { group: groupId, user: userId, source: "local" })) === 0) {
        await em.insert(GroupMember, { id: randomUUID(), group: groupId, user: userId, source: "local" });
      }
    });
  }

  /**
   * Removes a local membership. IdP-owned memberships change only at the IdP. Like adding, it needs everything the
   * group carries, so "Manage groups" can't take members out of a group above the actor (Administrators).
   */
  public async removeMember(groupId: string, userId: string, actor: EffectivePermissions): Promise<void> {
    await this.inTransaction(async (em) => {
      await this.requireGroup(em, groupId);
      assertActorHolds(actor, await permissionsCarriedBy(em, groupId), "remove members from groups carrying");
      await em.nativeDelete(GroupMember, { group: groupId, user: userId, source: "local" });
      await assertAdministratorRemains(em);
    });
  }

  private async inTransaction(work: (em: Em) => Promise<void>): Promise<void> {
    await this.database.fork().transactional(async (em) => {
      await this.version.bumpLocked(em);
      await work(em);
    });
  }

  private async requireGroup(em: Em, groupId: string): Promise<Group> {
    const group = await em.findOne(Group, { id: groupId });
    if (group === null) {
      throw new NotFoundError("Group not found.");
    }
    return group;
  }
}
