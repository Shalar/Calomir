/**
 * Purpose: Typed access to the calomir_system_state key/value table.
 * Responsibilities: Read values through a zod schema, write values, and make insert-once claims.
 * Public APIs: SystemStateStore, SystemStateKeys
 * Dependencies: @mikro-orm/core, @mikro-orm/sql, zod, ../db/entities
 * Notes: claim() relies on the primary key, so only one caller across all instances can win.
 */
import { UniqueConstraintViolationException, type EntityManager } from "@mikro-orm/core";
import type { AbstractSqlDriver } from "@mikro-orm/sql";
import type { z } from "zod";
import { SystemState } from "../db/entities/index.js";
import { ConfigFileError } from "../errors/app-errors.js";

export const SystemStateKeys = {
  firstAdminClaim: "setup.firstAdmin",
  setupCompletedAt: "setup.completedAt",
  passwordPolicy: "auth.passwordPolicy",
} as const;

export class SystemStateStore {
  public async read<T>(em: EntityManager<AbstractSqlDriver>, key: string, schema: z.ZodType<T>): Promise<T | undefined> {
    const row = await em.findOne(SystemState, { key });
    if (row === null) {
      return undefined;
    }
    const parsed = schema.safeParse(row.value);
    if (!parsed.success) {
      throw new ConfigFileError(`Stored value "${key}" is invalid: ${parsed.error.message}`);
    }
    return parsed.data;
  }

  public async write(em: EntityManager<AbstractSqlDriver>, key: string, value: unknown): Promise<void> {
    await em.upsert(SystemState, { key, value, updatedAt: new Date() });
  }

  /** Inserts the key only if it doesn't exist yet. Returns false if someone else already holds it. */
  public async claim(em: EntityManager<AbstractSqlDriver>, key: string, value: unknown): Promise<boolean> {
    try {
      await em.insert(SystemState, { key, value, updatedAt: new Date() });
      return true;
    } catch (error: unknown) {
      if (error instanceof UniqueConstraintViolationException) {
        return false;
      }
      throw error;
    }
  }
}
