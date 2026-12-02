/**
 * Purpose: Finishes a first single sign-on that was held for an emailed account link.
 * Responsibilities: POST /api/auth/oidc-link/confirm (the emailed link, in the browser that signed in: link and sign
 *                   in) and POST /api/auth/oidc-link/new (continue as a new user instead). Both set the session cookie,
 *                   clear the browser binding, are audited, and answer where to go next.
 * Public APIs: OidcLinkController
 * Dependencies: @nestjs/common, express, zod, ../../audit, ../../http/client-info, ../session-cookie,
 *               ../session-service, ./oidc-browser-binding, ./oidc-email-link.service
 * Notes: Public routes: the person isn't signed in yet. The browser binding cookie is what ties them to the held
 *        sign-in; the emailed token proves they receive mail at the local account's confirmed address.
 */
import { Body, Controller, HttpCode, Inject, Post, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { AuditLog } from "../../audit/audit-log.js";
import { clientInfoOf } from "../../http/client-info.js";
import { CurrentRequest } from "../../permissions/current-request.js";
import { Public } from "../../permissions/route-access.js";
import { parseInput } from "../../validation/parse-input.js";
import { writeSessionCookie } from "../session-cookie.js";
import { SessionService } from "../session-service.js";
import { clearLinkBinding, readLinkBinding } from "./oidc-browser-binding.js";
import { OidcEmailLinkService, type LinkedSignIn } from "./oidc-email-link.service.js";

const confirmSchema = z.object({ token: z.string().min(16).max(128) }).strict();

@Controller("api/auth/oidc-link")
@Public()
export class OidcLinkController {
  public constructor(
    @Inject(OidcEmailLinkService) private readonly links: OidcEmailLinkService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Post("confirm")
  @HttpCode(200)
  public async confirm(@Body() body: unknown, @CurrentRequest() request: Request, @Res({ passthrough: true }) response: Response): Promise<{ returnTo: string }> {
    const input = parseInput(confirmSchema, body);
    return this.finish(request, response, await this.links.confirm(input.token, readLinkBinding(request), clientInfoOf(request)));
  }

  @Post("new")
  @HttpCode(200)
  public async continueAsNew(@CurrentRequest() request: Request, @Res({ passthrough: true }) response: Response): Promise<{ returnTo: string }> {
    return this.finish(request, response, await this.links.continueAsNew(readLinkBinding(request), clientInfoOf(request)));
  }

  private async finish(request: Request, response: Response, result: LinkedSignIn): Promise<{ returnTo: string }> {
    clearLinkBinding(request, response);
    writeSessionCookie(request, response, result.sessionToken, this.sessions.cookieMaxAgeMs("oidc"));
    await this.audit.record({
      actor: { kind: "system", label: result.username },
      action: "auth.login",
      target: result.userId,
      details: { method: "oidc", provider: result.providerSlug, firstSignIn: result.created, ...(result.linked ? { linkedExistingUserByEmailLink: true } : {}) },
      ...(request.ip === undefined ? {} : { ipAddress: request.ip }),
    });
    return { returnTo: result.returnTo };
  }
}
