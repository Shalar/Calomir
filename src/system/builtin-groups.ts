/**
 * Purpose: Creates the built-in groups every instance needs.
 * Responsibilities: Ensure `guest` and `administrators` exist, administrators hold system.admin, the authz
 *                   version row exists, and one-time data upgrades have run.
 * Public APIs: BuiltinGroups, BUILTIN_GROUP_KEYS
 * Dependencies: @mikro-orm/core, ../db/entities, ../permissions/permission-catalog
 * Notes: Idempotent and safe to run at every start; a concurrent insert by another instance is ignored.
 */
import { randomUUID } from "node:crypto";
import { UniqueConstraintViolationException, type EntityManager } from "@mikro-orm/core";
import type { AbstractSqlDriver } from "@mikro-orm/sql";
import { Group, GroupPermission } from "../db/entities/index.js";
import { AuthzVersion } from "../permissions/authz-version.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { DataUpgrades, GUEST_DESCRIPTION } from "./data-upgrades.js";

export const BUILTIN_GROUP_KEYS = { guest: "guest", administrators: "administrators" } as const;

interface BuiltinGroupDefinition {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly permissions: readonly string[];
}

const DEFINITIONS: readonly BuiltinGroupDefinition[] = [
  {
    key: BUILTIN_GROUP_KEYS.guest,
    name: "Guest",
    description: GUEST_DESCRIPTION,
    permissions: [],
  },
  {
    key: BUILTIN_GROUP_KEYS.administrators,
    name: "Administrators",
    description: "Full control of this dashboard.",
    permissions: [Permissions.systemAdmin],
  },
];

export class BuiltinGroups {
  public async ensure(em: EntityManager<AbstractSqlDriver>): Promise<void> {
    await new AuthzVersion().ensure(em);
    await new DataUpgrades().run(em);
    for (const definition of DEFINITIONS) {
      const group = await this.ensureGroup(em, definition);
      for (const permission of definition.permissions) {
        await BuiltinGroups.ignoreDuplicate(async () => {
          const existing = await em.findOne(GroupPermission, { group: group.id, permission });
          if (existing === null) {
            await em.insert(GroupPermission, { id: randomUUID(), group: group.id, permission });
          }
        });
      }
    }
  }

  public async idOf(em: EntityManager<AbstractSqlDriver>, key: string): Promise<string> {
    const group = await em.findOneOrFail(Group, { key });
    return group.id;
  }

  private async ensureGroup(em: EntityManager<AbstractSqlDriver>, definition: BuiltinGroupDefinition): Promise<Group> {
    const existing = await em.findOne(Group, { key: definition.key });
    if (existing !== null) {
      return existing;
    }
    await BuiltinGroups.ignoreDuplicate(async () => {
      await em.insert(Group, {
        id: randomUUID(),
        key: definition.key,
        name: definition.name,
        description: definition.description,
        builtin: true,
        createdAt: new Date(),
      });
    });
    return em.findOneOrFail(Group, { key: definition.key });
  }

  private static async ignoreDuplicate(work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error: unknown) {
      if (!(error instanceof UniqueConstraintViolationException)) {
        throw error;
      }
    }
  }
}
