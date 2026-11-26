/**
 * Purpose: MikroORM entity for small named instance-wide values (setup claims, policies, modes).
 * Responsibilities: Define calomir_system_state as a key/value table with JSON values.
 * Public APIs: SystemState, SystemStateSchema
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: The primary key makes "insert once" claims safe across concurrent requests and instances.
 *        Values are validated with zod by their owners on every read.
 */
import { defineEntity, p } from "@mikro-orm/core";

export const SystemStateSchema = defineEntity({
  name: "SystemState",
  tableName: "calomir_system_state",
  properties: {
    key: p.string().length(128).primary(),
    value: p.json<unknown>(),
    updatedAt: p.datetime().onCreate(() => new Date()).onUpdate(() => new Date()),
  },
});

export class SystemState extends SystemStateSchema.class {}
SystemStateSchema.setClass(SystemState);
