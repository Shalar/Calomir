/**
 * Purpose: One-time adjustments to stored data when a release changes what existing rows mean.
 * Responsibilities: Run each upgrade once per database (claimed in calomir_system_state, so only one instance
 *                   runs it), in order, at start-up after migrations.
 * Public APIs: DataUpgrades
 * Dependencies: @mikro-orm/core, ../db/entities, ./system-state-store, ../permissions/permission-catalog
 * Notes: Schema changes belong in migrations; these only fix up data. Each upgrade must be safe on an empty
 *        (new) database.
 */
import { randomUUID } from "node:crypto";
import type { EntityManager } from "@mikro-orm/core";
import type { AbstractSqlDriver } from "@mikro-orm/sql";
import { Group, GroupPermission, SystemState } from "../db/entities/index.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { SystemStateStore } from "./system-state-store.js";

type Em = EntityManager<AbstractSqlDriver>;

interface DataUpgrade {
  readonly key: string;
  run(em: Em): Promise<void>;
}

const OLD_GUEST_DESCRIPTION = "Everyone, signed in or not. Signed-in users inherit it too.";
export const GUEST_DESCRIPTION = "Signed-out visitors only. Signed-in users never get Guest's permissions.";

const UPGRADES: readonly DataUpgrade[] = [
  {
    // users.manage used to include resetting passwords; that is now users.manage.passwords, granted with it.
    key: "upgrade.2026-11.usersManagePasswords",
    async run(em): Promise<void> {
      for (const grant of await em.find(GroupPermission, { permission: Permissions.usersManage })) {
        if ((await em.count(GroupPermission, { group: grant.group, permission: Permissions.usersManagePasswords })) === 0) {
          await em.insert(GroupPermission, { id: randomUUID(), group: grant.group, permission: Permissions.usersManagePasswords });
        }
      }
    },
  },
  {
    // Guest stopped applying to signed-in users; fix its built-in description unless an admin changed it.
    key: "upgrade.2026-11.guestDescription",
    async run(em): Promise<void> {
      await em.nativeUpdate(Group, { key: "guest", description: OLD_GUEST_DESCRIPTION }, { description: GUEST_DESCRIPTION });
    },
  },
];

export class DataUpgrades {
  private readonly state = new SystemStateStore();

  public async run(em: Em): Promise<void> {
    for (const upgrade of UPGRADES) {
      // Check first, so a normal restart never trips the unique key (which would abort a Postgres transaction).
      if ((await em.count(SystemState, { key: upgrade.key })) > 0) {
        continue;
      }
      await em.transactional(async (tx) => {
        if (await this.state.claim(tx, upgrade.key, new Date().toISOString())) {
          await upgrade.run(tx);
        }
      });
    }
  }
}
