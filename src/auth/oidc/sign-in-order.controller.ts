/**
 * Purpose: Admin routes for the order of sign-in methods.
 * Responsibilities: GET /api/admin/sign-in-order lists the methods in order (providers and "local");
 *                   POST /api/admin/sign-in-order/move places one after another (or at the top). Audited.
 * Public APIs: SignInOrderController
 * Dependencies: @nestjs/common, zod, ../../audit/audit-log, ./sign-in-order.service
 * Notes: Needs settings.manage. Providers above Local accounts are tried automatically; see AutoSignInFlow.
 */
import { Body, Controller, Get, HttpCode, Inject, Post } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../../audit/audit-log.js";
import { CurrentRequest } from "../../permissions/current-request.js";
import { Permissions } from "../../permissions/permission-catalog.js";
import { RequirePermission } from "../../permissions/route-access.js";
import { parseInput } from "../../validation/parse-input.js";
import { PrincipalResolver } from "../principal-resolver.js";
import { LOCAL_METHOD_ID, SignInOrderService, type SignInMethod } from "./sign-in-order.service.js";

const methodId = z.union([z.literal(LOCAL_METHOD_ID), z.uuid()]);
const moveSchema = z.object({ id: methodId, afterId: methodId.nullable() }).strict();

@Controller("api/admin/sign-in-order")
@RequirePermission(Permissions.settingsManage)
export class SignInOrderController {
  public constructor(
    @Inject(SignInOrderService) private readonly order: SignInOrderService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Get()
  public async list(): Promise<SignInMethod[]> {
    return this.order.methods();
  }

  @Post("move")
  @HttpCode(204)
  public async move(@Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(moveSchema, body);
    await this.order.move(input.id, input.afterId);
    await this.audit.record({ actor: await this.principals.resolve(request), action: "settings.signInOrder.move", target: input.id, details: { afterId: input.afterId } });
  }
}
