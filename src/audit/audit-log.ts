/**
 * Purpose: Records security-relevant actions in the audit log.
 * Responsibilities: Write one AuditEvent per call; never throw into the caller's flow.
 * Public APIs: AuditLog, AuditEntry
 * Dependencies: @nestjs/common, ../db, ../permissions/principal
 * Notes: Callers must not pass secrets in details. A failed write is logged and swallowed, because an
 *        audit outage shouldn't lock admins out.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { AuditEvent } from "../db/entities/index.js";
import { describePrincipal, type Principal } from "../permissions/principal.js";

export interface AuditEntry {
  readonly actor: Principal | { readonly kind: "system"; readonly label: string };
  readonly action: string;
  readonly target?: string;
  readonly details?: Record<string, unknown>;
  readonly ipAddress?: string;
}

@Injectable()
export class AuditLog {
  private readonly logger = new Logger(AuditLog.name);

  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async record(entry: AuditEntry): Promise<void> {
    const actor = entry.actor;
    try {
      await this.database.fork().insert(AuditEvent, {
        id: randomUUID(),
        occurredAt: new Date(),
        actorUserId: actor.kind === "user" ? actor.userId : null,
        actorLabel: actor.kind === "system" ? actor.label : describePrincipal(actor),
        action: entry.action,
        target: entry.target ?? null,
        details: entry.details ?? null,
        ipAddress: entry.ipAddress ?? null,
      });
    } catch (error: unknown) {
      this.logger.error(`Could not write audit event ${entry.action}: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }
}
