/**
 * Purpose: Admin route to read recent audit events.
 * Responsibilities: GET /api/admin/audit?limit=&before= returning newest first, each target with its current name
 *                   when it's something people name (a user, group, menu item, widget, secret or provider).
 * Public APIs: AuditController
 * Dependencies: @nestjs/common, zod, ../db
 * Notes: Read-only; the audit log has no delete route.
 */
import { Controller, Get, Inject, Query } from "@nestjs/common";
import { z } from "zod";
import { DatabaseHandle } from "../db/database-handle.js";
import { AuditEvent, Group, MenuItem, OidcProvider, Secret, User, Widget } from "../db/entities/index.js";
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
  /** What the target is called now (a user, group, menu item, widget, secret or sign-in provider), if it still exists. */
  readonly targetLabel: string | null;
  readonly details: Record<string, unknown> | null;
  readonly ipAddress: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller("api/admin/audit")
export class AuditController {
  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  @RequirePermission(Permissions.auditRead)
  @Get()
  public async list(@Query() query: unknown): Promise<AuditEventView[]> {
    const input = parseInput(querySchema, query);
    const where = input.before === undefined ? {} : { occurredAt: { $lt: new Date(input.before) } };
    const events = await this.database.fork().find(AuditEvent, where, { orderBy: { occurredAt: "desc" }, limit: input.limit });
    const labels = await this.targetLabels(events.flatMap((event) => (event.target == null ? [] : [event.target])));
    return events.map((event) => ({
      id: event.id,
      occurredAt: event.occurredAt.toISOString(),
      actorLabel: event.actorLabel,
      action: event.action,
      target: event.target ?? null,
      targetLabel: event.target == null ? null : (labels.get(event.target) ?? null),
      details: event.details ?? null,
      ipAddress: event.ipAddress ?? null,
    }));
  }

  /** The current names of the targets that are ids of things people name. Gone ones (deleted since) have none. */
  private async targetLabels(targets: readonly string[]): Promise<Map<string, string>> {
    const ids = [...new Set(targets.filter((target) => UUID.test(target)))];
    const labels = new Map<string, string>();
    if (ids.length === 0) {
      return labels;
    }
    const em = this.database.fork();
    const where = { id: { $in: ids } };
    for (const user of await em.find(User, where)) {
      labels.set(user.id, user.displayName === user.username ? user.username : `${user.displayName} (${user.username})`);
    }
    for (const group of await em.find(Group, where)) {
      labels.set(group.id, group.name);
    }
    for (const item of await em.find(MenuItem, where)) {
      labels.set(item.id, item.label);
    }
    for (const widget of await em.find(Widget, where)) {
      labels.set(widget.id, widget.title);
    }
    for (const secret of await em.find(Secret, where)) {
      labels.set(secret.id, secret.name);
    }
    for (const provider of await em.find(OidcProvider, where)) {
      labels.set(provider.id, provider.displayName);
    }
    return labels;
  }
}
