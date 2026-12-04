/**
 * Purpose: Admin routes for gemstone repositories.
 * Responsibilities: GET/POST /api/admin/repositories (list, add with a pinned key), POST /:id/refresh,
 *                   POST /:id/enable and /:id/disable, DELETE /:id
 *                   (settings.manage); GET /widgets and POST /widgets/install (widgets.manage); GET /themes and
 *                   POST /themes/install (appearance.manage). Audited.
 * Public APIs: RepositoriesController
 * Dependencies: @nestjs/common, zod, @diademwom/repo-client (address, key and id rules), ../audit,
 *               ../auth/principal-resolver, ../permissions, ./repository.service
 * Notes: Adding a repository is a trust decision (its key decides what may be installed), so it needs the system
 *        settings permission; installing from one needs the permission for that kind of package.
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { Permissions } from "../permissions/permission-catalog.js";
import type { UserPrincipal } from "../permissions/principal.js";
import { RequirePermission } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { GEMSTONE_ID_PATTERN, isPublicKey, MAX_URL_LENGTH, RepoClientError, SEGMENT_PATTERN, validateIndexUrl } from "@diademwom/repo-client";
import { RepositoryService, type AvailablePackage, type PackageBucket, type RepositoryView } from "./repository.service.js";

/** An https address of an index.json, without credentials, query or fragment (repo-client's rule). */
const repositoryUrlSchema = z.string().trim().max(MAX_URL_LENGTH).refine((text) => {
  try {
    validateIndexUrl(text);
    return true;
  } catch (error: unknown) {
    if (error instanceof RepoClientError) {
      return false;
    }
    throw error;
  }
}, "An https address of an index.json, without credentials.");
const publicKeySchema = z.string().trim().refine(isPublicKey, "ed25519:<base64>");
const addSchema = z.object({ url: repositoryUrlSchema, publicKey: publicKeySchema }).strict();
const installSchema = z.object({ repository: z.string().regex(SEGMENT_PATTERN), id: z.string().regex(GEMSTONE_ID_PATTERN) }).strict();

@Controller("api/admin/repositories")
export class RepositoriesController {
  public constructor(
    @Inject(RepositoryService) private readonly repositories: RepositoryService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Get()
  @RequirePermission(Permissions.settingsManage)
  public async list(): Promise<RepositoryView[]> {
    return this.repositories.list();
  }

  @Post()
  @RequirePermission(Permissions.settingsManage)
  public async add(@Body() body: unknown, @CurrentRequest() request: Request): Promise<RepositoryView> {
    const input = parseInput(addSchema, body);
    const actor = await this.user(request);
    const view = await this.repositories.add(input.url, input.publicKey, actor.userId);
    await this.audit.record({ actor, action: "repository.add", target: view.id, details: { url: view.url, name: view.name } });
    return view;
  }

  @Post(":id/refresh")
  @RequirePermission(Permissions.settingsManage)
  public async refresh(@Param("id") id: string): Promise<RepositoryView> {
    return this.repositories.refresh(id);
  }

  @Post(":id/enable")
  @RequirePermission(Permissions.settingsManage)
  public async enable(@Param("id") id: string, @CurrentRequest() request: Request): Promise<RepositoryView> {
    return this.setEnabled(id, true, request);
  }

  @Post(":id/disable")
  @RequirePermission(Permissions.settingsManage)
  public async disable(@Param("id") id: string, @CurrentRequest() request: Request): Promise<RepositoryView> {
    return this.setEnabled(id, false, request);
  }

  @Delete(":id")
  @HttpCode(204)
  @RequirePermission(Permissions.settingsManage)
  public async remove(@Param("id") id: string, @CurrentRequest() request: Request): Promise<void> {
    await this.repositories.remove(id);
    await this.audit.record({ actor: await this.user(request), action: "repository.remove", target: id });
  }

  @Get("widgets")
  @RequirePermission(Permissions.widgetsManage)
  public async widgets(): Promise<AvailablePackage[]> {
    return this.repositories.available("widgets");
  }

  @Post("widgets/install")
  @RequirePermission(Permissions.widgetsManage)
  public async installWidget(@Body() body: unknown, @CurrentRequest() request: Request): Promise<{ readonly version: string }> {
    return this.install("widgets", body, request);
  }

  @Get("themes")
  @RequirePermission(Permissions.appearanceManage)
  public async themes(): Promise<AvailablePackage[]> {
    return this.repositories.available("themes");
  }

  @Post("themes/install")
  @RequirePermission(Permissions.appearanceManage)
  public async installTheme(@Body() body: unknown, @CurrentRequest() request: Request): Promise<{ readonly version: string }> {
    return this.install("themes", body, request);
  }

  private async setEnabled(id: string, enabled: boolean, request: Request): Promise<RepositoryView> {
    const actor = await this.user(request);
    const view = await this.repositories.setEnabled(id, enabled);
    await this.audit.record({ actor, action: enabled ? "repository.enable" : "repository.disable", target: view.id, details: { url: view.url } });
    return view;
  }

  private async install(bucket: PackageBucket, body: unknown, request: Request): Promise<{ readonly version: string }> {
    const input = parseInput(installSchema, body);
    const actor = await this.user(request);
    const result = await this.repositories.install(bucket, input.repository, input.id, actor.userId);
    const action = bucket === "widgets" ? (result.replaced ? "widget.package.replace" : "widget.package.install") : (result.replaced ? "theme.replace" : "theme.install");
    await this.audit.record({ actor, action, target: input.id, details: { version: result.version, repository: input.repository } });
    return { version: result.version };
  }

  private async user(request: Request): Promise<UserPrincipal> {
    const principal = await this.principals.resolve(request);
    if (principal.kind !== "user") {
      throw new Error("Guard let a guest through to an admin route.");
    }
    return principal;
  }
}
