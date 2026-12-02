/**
 * Purpose: Browser-facing OIDC routes plus the provider's back-channel logout endpoint.
 * Responsibilities: Redirect to the provider, handle its callback (cookie, audit, redirect back), and accept
 *                   back-channel logout tokens.
 * Public APIs: OidcController (GET /api/auth/oidc/:slug/start, GET /api/auth/oidc/:slug/callback,
 *              POST /api/auth/oidc/:slug/backchannel-logout)
 * Dependencies: @nestjs/common, ./oidc-login.service, ./backchannel-logout.service, ../../audit/audit-log
 * Notes: Start sets a per-provider browser-binding cookie that the callback must present (login CSRF). A silent
 *        (automatic) attempt that the provider declines hands over to AutoSignInFlow instead of failing.
 *        Callback failures redirect to /?signin_error=<code> and are audited; details stay in the server log.
 */
import { Body, Controller, Get, Header, HttpCode, Inject, Logger, Param, Post, Query, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { AuditLog } from "../../audit/audit-log.js";
import { SessionService } from "../session-service.js";
import { AppError } from "../../errors/app-errors.js";
import { clientInfoOf } from "../../http/client-info.js";
import { CurrentRequest } from "../../permissions/current-request.js";
import { AllowWhileActionsPending, Public } from "../../permissions/route-access.js";
import { parseInput } from "../../validation/parse-input.js";
import { writeSessionCookie } from "../session-cookie.js";
import { AutoSignInFlow } from "./auto-sign-in.js";
import { BackchannelLogoutService } from "./backchannel-logout.service.js";
import { clearOidcBinding, issueOidcBinding, readOidcBinding, writeLinkBinding } from "./oidc-browser-binding.js";
import { OidcLoginService } from "./oidc-login.service.js";

const slugSchema = z.string().regex(/^[a-z0-9-]{1,64}$/);
const startQuery = z.object({ returnTo: z.string().max(512).optional() });
const logoutBody = z.object({ logout_token: z.string().min(1).max(16_384) });

@Controller("api/auth/oidc/:slug")
@AllowWhileActionsPending()
@Public()
export class OidcController {
  private readonly logger = new Logger(OidcController.name);

  public constructor(
    @Inject(OidcLoginService) private readonly login: OidcLoginService,
    @Inject(BackchannelLogoutService) private readonly backchannel: BackchannelLogoutService,
    @Inject(AuditLog) private readonly audit: AuditLog,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AutoSignInFlow) private readonly autoSignIn: AutoSignInFlow,
  ) {}

  @Get("start")
  public async start(@Param("slug") slug: string, @Query() query: unknown, @CurrentRequest() request: Request, @Res() response: Response): Promise<void> {
    try {
      const checkedSlug = parseInput(slugSchema, slug);
      const binding = issueOidcBinding(request, response, checkedSlug);
      const url = await this.login.start(checkedSlug, OidcController.origin(request), parseInput(startQuery, query).returnTo, binding);
      response.redirect(302, url.toString());
    } catch (error: unknown) {
      this.fail(response, error, "start");
    }
  }

  @Get("callback")
  public async callback(@Param("slug") slug: string, @CurrentRequest() request: Request, @Res() response: Response): Promise<void> {
    const client = clientInfoOf(request);
    const url = new URL(request.originalUrl, OidcController.origin(request));
    try {
      const checkedSlug = parseInput(slugSchema, slug);
      if (url.searchParams.has("error")) {
        // An automatic (silent) attempt the provider declined because the person isn't signed in there: try the next.
        const declined = await this.login.silentDeclined(checkedSlug, url, readOidcBinding(request, checkedSlug));
        if (declined !== undefined) {
          clearOidcBinding(request, response, checkedSlug);
          await this.autoSignIn.continue(request, response, checkedSlug, declined.returnTo);
          return;
        }
        throw new Error(`Provider returned error: ${url.searchParams.get("error") ?? ""}`);
      }
      const binding = readOidcBinding(request, checkedSlug);
      clearOidcBinding(request, response, checkedSlug);
      const result = await this.login.complete(checkedSlug, url, binding, client);
      if (result.kind === "linkPending") {
        // A link went to the matching local account's confirmed address; this browser waits for it.
        writeLinkBinding(request, response, result.binding);
        await this.audit.record({ actor: { kind: "guest" }, action: "auth.oidc.linkOffered", details: { provider: result.providerSlug }, ...(client.ipAddress === undefined ? {} : { ipAddress: client.ipAddress }) });
        response.redirect(302, `/link-account?to=${encodeURIComponent(result.maskedEmail)}`);
        return;
      }
      writeSessionCookie(request, response, result.token, this.sessions.cookieMaxAgeMs("oidc"));
      await this.audit.record({
        actor: { kind: "system", label: result.username },
        action: "auth.login",
        target: result.userId,
        details: {
          method: "oidc", provider: result.providerSlug, firstSignIn: result.created, ...(result.linkedByEmail ? { linkedExistingUserByEmail: true } : {}),
          // A new user although a local user has this email: say why they weren't linked, so an admin can merge them.
          ...(result.linkSkipped === undefined ? {} : { linkSkipped: result.linkSkipped.reason, sameEmailAs: result.linkSkipped.localUsername }),
        },
        ...(client.ipAddress === undefined ? {} : { ipAddress: client.ipAddress }),
      });
      response.redirect(302, result.returnTo);
    } catch (error: unknown) {
      await this.audit.record({ actor: { kind: "guest" }, action: "auth.login.failed", details: { method: "oidc", provider: slug }, ...(client.ipAddress === undefined ? {} : { ipAddress: client.ipAddress }) });
      this.fail(response, error, "callback");
    }
  }

  @Post("backchannel-logout")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  public async backchannelLogout(@Param("slug") slug: string, @Body() body: unknown): Promise<void> {
    const ended = await this.backchannel.handle(parseInput(slugSchema, slug), parseInput(logoutBody, body).logout_token);
    await this.audit.record({ actor: { kind: "system", label: `idp:${slug}` }, action: "auth.backchannelLogout", details: { sessionsEnded: ended } });
  }

  private fail(response: Response, error: unknown, step: string): void {
    this.logger.warn(`OIDC ${step} failed: ${error instanceof Error ? error.message : "unknown error"}`);
    const code = error instanceof AppError ? error.code : "oidc_failed";
    response.redirect(302, `/?signin_error=${encodeURIComponent(code)}`);
  }

  private static origin(request: Request): string {
    return `${request.protocol}://${request.host}`;
  }
}
