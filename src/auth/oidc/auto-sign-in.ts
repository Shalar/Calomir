/**
 * Purpose: Automatic sign-in: try the providers above "Local accounts", in order, without showing any page.
 * Responsibilities: GET /api/auth/auto starts the chain once per browser session (a session cookie guards against
 *                   loops); each attempt is a silent OIDC sign-in (prompt=none). When a provider has no session for
 *                   the person, the callback asks this flow for the next provider, and when none is left the browser
 *                   goes back where it was, with no error. Also marks the browser after signing out, so it isn't
 *                   signed straight back in.
 * Public APIs: AutoSignInController, AutoSignInFlow, markAutoSignInTried, AUTO_SIGN_IN_COOKIE
 * Dependencies: @nestjs/common, express, zod, ./oidc-login.service, ./sign-in-order.service, ./oidc-browser-binding,
 *               ../principal-resolver
 * Notes: Never runs for someone already signed in. A provider that fails for any other reason ends the chain with the
 *        usual sign-in error (see OidcController). The cookie lives until the browser closes.
 */
import { Controller, Get, Inject, Injectable, Logger, Query, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { CurrentRequest } from "../../permissions/current-request.js";
import { AllowWhileActionsPending, Public } from "../../permissions/route-access.js";
import { parseInput } from "../../validation/parse-input.js";
import { PrincipalResolver } from "../principal-resolver.js";
import { issueOidcBinding } from "./oidc-browser-binding.js";
import { OidcLoginService } from "./oidc-login.service.js";
import { SignInOrderService } from "./sign-in-order.service.js";

export const AUTO_SIGN_IN_COOKIE = "calomir_auto_signin";

/** Marks this browser session as done with automatic sign-in (tried, or signed out on purpose). */
export function markAutoSignInTried(request: Request, response: Response): void {
  response.cookie(AUTO_SIGN_IN_COOKIE, "tried", { httpOnly: true, sameSite: "lax", secure: request.secure, path: "/" });
}

function alreadyTried(request: Request): boolean {
  const cookies: unknown = request.cookies;
  return typeof cookies === "object" && cookies !== null && (cookies as Record<string, unknown>)[AUTO_SIGN_IN_COOKIE] === "tried";
}

@Injectable()
export class AutoSignInFlow {
  private readonly logger = new Logger(AutoSignInFlow.name);

  public constructor(
    @Inject(OidcLoginService) private readonly login: OidcLoginService,
    @Inject(SignInOrderService) private readonly order: SignInOrderService,
  ) {}

  /** Sends the browser to the next automatic provider after `afterSlug` (the first when undefined), or to `returnTo`. */
  public async continue(request: Request, response: Response, afterSlug: string | undefined, returnTo: string): Promise<void> {
    let slug = await this.order.nextAutomatic(afterSlug);
    while (slug !== undefined) {
      try {
        const binding = issueOidcBinding(request, response, slug);
        const url = await this.login.start(slug, AutoSignInFlow.origin(request), returnTo, binding, true);
        response.redirect(302, url.toString());
        return;
      } catch (error: unknown) {
        // A provider that can't even start (unreachable, turned off) is skipped, not shown as an error.
        this.logger.warn(`Automatic sign-in skipped ${slug}: ${error instanceof Error ? error.message : "unknown error"}`);
        slug = await this.order.nextAutomatic(slug);
      }
    }
    response.redirect(302, OidcLoginService.safeReturnTo(returnTo));
  }

  public static origin(request: Request): string {
    return `${request.protocol}://${request.host}`;
  }
}

const autoQuery = z.object({ returnTo: z.string().max(512).optional() });

@Controller("api/auth/auto")
@AllowWhileActionsPending()
@Public()
export class AutoSignInController {
  public constructor(
    @Inject(AutoSignInFlow) private readonly flow: AutoSignInFlow,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
  ) {}

  /** Tries automatic sign-in once per browser session; otherwise (or when signed in) goes straight to returnTo. */
  @Get()
  public async start(@Query() query: unknown, @CurrentRequest() request: Request, @Res() response: Response): Promise<void> {
    const returnTo = OidcLoginService.safeReturnTo(parseInput(autoQuery, query).returnTo);
    if (alreadyTried(request) || (await this.principals.resolve(request)).kind === "user") {
      response.redirect(302, returnTo);
      return;
    }
    markAutoSignInTried(request, response);
    await this.flow.continue(request, response, undefined, returnTo);
  }
}
