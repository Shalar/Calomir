/**
 * Purpose: Admin routes for password policies: the default policy and per-group policies.
 * Responsibilities: GET/PUT /api/admin/password-policy (default), GET /api/admin/password-policy/groups,
 *                   PUT/DELETE /api/admin/password-policy/groups/:groupId; validated and audited.
 * Public APIs: PasswordPolicyController
 * Dependencies: @nestjs/common, ./password-policy, ../audit/audit-log
 * Notes: Changing a policy doesn't invalidate existing passwords; it applies at the next change. Guest can't
 *        have a policy: it's for signed-out visitors, who have no password.
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Put } from "@nestjs/common";
import { z } from "zod";
import { Group, GroupPasswordPolicy } from "../db/entities/index.js";
import { ConflictError, NotFoundError } from "../errors/app-errors.js";
import { BUILTIN_GROUP_KEYS } from "../system/builtin-groups.js";
import type { Request } from "express";
import { AuditLog } from "../audit/audit-log.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { RequirePermission } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { PasswordPolicyService, passwordPolicySchema, type PasswordPolicy } from "./password-policy.js";
import { PrincipalResolver } from "./principal-resolver.js";

@Controller("api/admin/password-policy")
@RequirePermission(Permissions.settingsManage)
export class PasswordPolicyController {
  private readonly policies = new PasswordPolicyService();

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Get()
  public async read(): Promise<PasswordPolicy> {
    return this.policies.load(this.database.fork());
  }

  @Put()
  public async update(@Body() body: unknown, @CurrentRequest() request: Request): Promise<PasswordPolicy> {
    const policy = parseInput(passwordPolicySchema, body);
    await this.policies.save(this.database.fork(), policy);
    await this.audit.record({ actor: await this.principals.resolve(request), action: "settings.passwordPolicy.update", details: policy });
    return policy;
  }

  @Get("groups")
  public async groupPolicies(): Promise<{ groupId: string; policy: PasswordPolicy }[]> {
    const policies = await this.policies.groupPolicies(this.database.fork());
    return [...policies.entries()].map(([groupId, policy]) => ({ groupId, policy }));
  }

  @Put("groups/:groupId")
  public async setGroupPolicy(@Param("groupId") groupId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<PasswordPolicy> {
    const policy = parseInput(passwordPolicySchema, body);
    const id = await this.requireGroup(parseInput(z.uuid(), groupId));
    await this.database.fork().upsert(GroupPasswordPolicy, { group: id, policy, updatedAt: new Date() });
    await this.audit.record({ actor: await this.principals.resolve(request), action: "groups.passwordPolicy.update", target: id, details: policy });
    return policy;
  }

  @Delete("groups/:groupId")
  @HttpCode(204)
  public async removeGroupPolicy(@Param("groupId") groupId: string, @CurrentRequest() request: Request): Promise<void> {
    const id = parseInput(z.uuid(), groupId);
    await this.database.fork().nativeDelete(GroupPasswordPolicy, { group: id });
    await this.audit.record({ actor: await this.principals.resolve(request), action: "groups.passwordPolicy.remove", target: id });
  }

  private async requireGroup(groupId: string): Promise<string> {
    const group = await this.database.fork().findOne(Group, { id: groupId });
    if (group === null) {
      throw new NotFoundError("Group not found.");
    }
    if (group.key === BUILTIN_GROUP_KEYS.guest) {
      throw new ConflictError("Guest is for signed-out visitors, who have no password, so it can't have a password policy.");
    }
    return group.id;
  }
}
