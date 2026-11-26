/**
 * Purpose: Admin route to read recent audit events.
 * Responsibilities: GET /api/admin/audit?limit=&before= returning newest first.
 * Public APIs: AuditController
 * Dependencies: @nestjs/common, zod, ../db
 * Notes: Read-only; the audit log has no delete route.
 */
import { Controller, Get, Inject, Query } from "@nestjs/common";
import { z } from "zod";
import { DatabaseHandle } from "../db/database-handle.js";
import { AuditEvent } from "../db/entities/index.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { RequirePermission } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  before: z.iso.datetime().optional(),
});

export interface AuditEventView {
  readonly id: string;
  readonly occurredAt: string;
  readonly actorLabel: string;
  readonly action: string;
  readonly target: string | null;
  readonly details: Record<string, unknown> | null;
  readonly ipAddress: string | null;
}

@Controller("api/admin/audit")
export class AuditController {
  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  @RequirePermission(Permissions.auditRead)
  @Get()
  public async list(@Query() query: unknown): Promise<AuditEventView[]> {
    const input = parseInput(querySchema, query);
    const where = input.before === undefined ? {} : { occurredAt: { $lt: new Date(input.before) } };
    const events = await this.database.fork().find(AuditEvent, where, { orderBy: { occurredAt: "desc" }, limit: input.limit });
    return events.map((event) => ({
      id: event.id,
      occurredAt: event.occurredAt.toISOString(),
      actorLabel: event.actorLabel,
      action: event.action,
      target: event.target ?? null,
      details: event.details ?? null,
      ipAddress: event.ipAddress ?? null,
    }));
  }
}
