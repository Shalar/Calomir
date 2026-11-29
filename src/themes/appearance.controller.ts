/**
 * Purpose: Appearance routes for everyone: what the shell looks like, theme CSS, and a user's own choice.
 * Responsibilities: GET /api/appearance (public: name, logo, themes, defaults and this visitor's effective theme),
 *                   GET /api/themes/:name/css (public; unknown names get the built-in theme), and
 *                   PUT /api/me/appearance (signed in: save the caller's theme and mode).
 * Public APIs: AppearanceController
 * Dependencies: @nestjs/common, ../auth/principal-resolver, ./appearance.service, ./theme-catalog
 * Notes: Themes and branding aren't secret, so they're public; the sign-in page needs them too. Identity comes
 *        from the session only. The CSS route serves engine-built CSS, never stored text.
 */
import { Body, Controller, Get, Inject, Param, Put, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { AllowWhileActionsPending, Public, RequireSignIn } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { userAppearanceSchema } from "./appearance-settings.js";
import { AppearanceService, type AppearanceView } from "./appearance.service.js";
import { ThemeCatalog } from "./theme-catalog.js";

@Controller("api")
@AllowWhileActionsPending()
export class AppearanceController {
  public constructor(
    @Inject(AppearanceService) private readonly appearance: AppearanceService,
    @Inject(ThemeCatalog) private readonly catalog: ThemeCatalog,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
  ) {}

  @Get("appearance")
  @Public()
  public async view(@CurrentRequest() request: Request): Promise<AppearanceView> {
    return this.appearance.viewFor(await this.principals.resolve(request));
  }

  @Get("themes/:name/css")
  @Public()
  public css(@Param("name") name: string, @Res() response: Response): void {
    response.setHeader("Content-Type", "text/css; charset=utf-8");
    // A theme can be replaced in place, so browsers check back each time (cheap: it's small and cached here).
    response.setHeader("Cache-Control", "no-cache");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.status(200).send(this.catalog.cssFor(ThemeCatalog.isValidName(name) ? name : ""));
  }

  @Put("me/appearance")
  @RequireSignIn()
  public async choose(@Body() body: unknown, @CurrentRequest() request: Request): Promise<AppearanceView> {
    const input = parseInput(userAppearanceSchema, body);
    const principal = await this.principals.resolve(request);
    if (principal.kind !== "user") {
      throw new Error("Guard let a guest through to an account route.");
    }
    await this.appearance.setPreference(principal.userId, input.theme, input.mode);
    return this.appearance.viewFor(principal);
  }
}
