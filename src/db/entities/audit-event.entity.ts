/**
 * Purpose: MikroORM entity for one audit log entry.
 * Responsibilities: Define calomir_audit_event.
 * Public APIs: AuditEvent, AuditEventSchema
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: actorUserId has no foreign key, so history survives deleting a user. Never store secrets in details.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";

export const AuditEventSchema = defineEntity({
  name: "AuditEvent",
  tableName: "calomir_audit_event",
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    occurredAt: p.datetime().onCreate(() => new Date()).index(),
    actorUserId: p.uuid().nullable(),
    actorLabel: p.string().length(256),
    action: p.string().length(128).index(),
    target: p.string().length(256).nullable(),
    details: p.json<Record<string, unknown>>().nullable(),
    ipAddress: p.string().length(64).nullable(),
  },
});

export class AuditEvent extends AuditEventSchema.class {}
AuditEventSchema.setClass(AuditEvent);
