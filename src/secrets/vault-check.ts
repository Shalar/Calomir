/**
 * Purpose: Makes sure the database and the master key belong together before Calomir starts using them.
 * Responsibilities: Keep a check value in the database: a keyed hash derived from the master key (it reveals nothing
 *                   about the key). The first start with a database records it; every later start compares it. A
 *                   different key (or a missing one, which Calomir would otherwise replace with a new one) stops
 *                   startup with a plain message, and a key file created just now for a missing one is removed again,
 *                   so nothing changes until the right key is restored.
 * Public APIs: VaultCheck (verify at startup; matches for the setup wizard's database check), MasterKeyMismatchError
 * Dependencies: node:fs, ../db/database-handle, ../system/system-state-store, ./secret-vault
 * Notes: Without this, a lost key went unnoticed until something encrypted was used: two-factor sign-in, single
 *        sign-on, widgets and email would all fail, and a new key would have been written over the gap.
 */
import { rmSync } from "node:fs";
import type { EntityManager } from "@mikro-orm/core";
import type { AbstractSqlDriver } from "@mikro-orm/sql";
import { z } from "zod";
import type { DatabaseHandle } from "../db/database-handle.js";
import { SystemStateStore } from "../system/system-state-store.js";
import type { SecretVault } from "./secret-vault.js";

const KEY = "vault.check";

/** The database and master.key don't belong together. Startup stops and prints only this message. */
export class MasterKeyMismatchError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "MasterKeyMismatchError";
  }
}

export class VaultCheck {
  private readonly state = new SystemStateStore();

  /** Whether `vault`'s key is the one the database expects: true or false, or undefined when it expects none yet. */
  public async matches(em: EntityManager<AbstractSqlDriver>, vault: SecretVault): Promise<boolean | undefined> {
    const stored = await this.state.read(em, KEY, z.string());
    return stored === undefined ? undefined : stored === VaultCheck.valueOf(vault);
  }

  private static valueOf(vault: SecretVault): string {
    return vault.keyedHash("vault-check", "calomir").toString("hex");
  }

  /**
   * Records the key's check value in a database that has none, or checks it. `createdKeyFile` is the key file if it
   * was missing and was just created; it's removed again when the database expects another key.
   */
  public async verify(database: DatabaseHandle, vault: SecretVault, keyFile: string, createdKeyFile: boolean): Promise<void> {
    const expected = VaultCheck.valueOf(vault);
    const em = database.fork();
    const stored = await this.state.read(em, KEY, z.string());
    if (stored === undefined) {
      await this.state.claim(em, KEY, expected);
      return;
    }
    if (stored === expected) {
      return;
    }
    if (createdKeyFile) {
      rmSync(keyFile, { force: true });
      throw new MasterKeyMismatchError(`${keyFile} is missing, but this database was set up with one: everything encrypted in it (two-factor sign-in, single sign-on, widget secrets, the email password) needs that key. Restore master.key from your backup and start Calomir again. Nothing was changed.`);
    }
    throw new MasterKeyMismatchError(`${keyFile} isn't the key this database was set up with: everything encrypted in it (two-factor sign-in, single sign-on, widget secrets, the email password) needs the original. Restore the original master.key from your backup and start Calomir again. Nothing was changed.`);
  }
}
