/**
 * Purpose: Admin routes for the secret store.
 * Responsibilities: GET /api/admin/secrets (names, types, descriptions, allowed addresses, which widgets use each;
 *                   never values), POST (add a key, login or private address), PUT /:id (edit; the value only when
 *                   given; the type can't change), DELETE /:id. Audited without values or private addresses.
 * Public APIs: SecretsController
 * Dependencies: @nestjs/common, zod, ../audit, ../auth/principal-resolver, ./secret-store.service
 * Notes: Needs secrets.manage. Changing a secret's value or addresses empties the widget response cache and the
 *        services' sign-in sessions, so nothing fetched or signed in with the old one is used again.
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { RequirePermission } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { ResponseCache } from "../widgets/host/response-cache.js";
import { ServiceSessions } from "../widgets/host/service-sessions.js";
import { originOf, secretCreateSchema, SecretStoreService, secretUpdateSchema, type SecretView } from "./secret-store.service.js";

const id = z.uuid();

@Controller("api/admin/secrets")
@RequirePermission(Permissions.secretsManage)
export class SecretsController {
  public constructor(
    @Inject(SecretStoreService) private readonly secrets: SecretStoreService,
    @Inject(ResponseCache) private readonly cache: ResponseCache,
    @Inject(ServiceSessions) private readonly sessions: ServiceSessions,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Get()
  public async list(): Promise<SecretView[]> {
    return this.secrets.list();
  }

  @Post()
  public async create(@Body() body: unknown, @CurrentRequest() request: Request): Promise<{ id: string }> {
    const input = parseInput(secretCreateSchema, body);
    const created = await this.secrets.create(input);
    // A private address is itself secret: only its origin is recorded.
    const allowedOrigins = input.type === "address" ? [originOf(input.address)] : input.allowedOrigins;
    await this.audit.record({ actor: await this.principals.resolve(request), action: "secret.create", target: created, details: { name: input.name, type: input.type, allowedOrigins } });
    return { id: created };
  }

  @Put(":id")
  @HttpCode(204)
  public async update(@Param("id") secretId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(secretUpdateSchema, body);
    const changed = await this.secrets.update(parseInput(id, secretId), input);
    if (changed.valueChanged || changed.originsChanged) {
      this.cache.clear();
      this.sessions.clear();
    }
    await this.audit.record({ actor: await this.principals.resolve(request), action: "secret.update", target: secretId, details: { name: input.name, type: input.type, valueChanged: changed.valueChanged, allowedOrigins: changed.allowedOrigins } });
  }

  @Delete(":id")
  @HttpCode(204)
  public async remove(@Param("id") secretId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.secrets.delete(parseInput(id, secretId));
    this.cache.clear();
    this.sessions.clear();
    await this.audit.record({ actor: await this.principals.resolve(request), action: "secret.delete", target: secretId });
  }
}
