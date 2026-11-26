/**
 * Purpose: Admin routes to read and change the local password policy.
 * Responsibilities: GET/PUT /api/admin/password-policy, validated and audited.
 * Public APIs: PasswordPolicyController
 * Dependencies: @nestjs/common, ./password-policy, ../audit/audit-log
 * Notes: Changing the policy doesn't invalidate existing passwords; it applies at the next change.
 */
import { Body, Controller, Get, Inject, Put } from "@nestjs/common";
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
}
