/**
 * Purpose: A signed-in user's own profile and interface language.
 * Responsibilities: GET /api/me/profile (username, name, email, where the account comes from, how this session
 *                   signed in, own language); PUT /api/me/language (save the language, or null to use the
 *                   device's language, falling back to the instance default).
 * Public APIs: ProfileController, ProfileView
 * Dependencies: @nestjs/common, ../db, ./principal-resolver, ../preferences
 * Notes: Identity comes from the session only. Profile details are read-only here for now: a self-set email
 *        must be verified before it can count, which comes with password reset by email.
 */
import { Body, Controller, Get, HttpCode, Inject, Put } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { DatabaseHandle } from "../db/database-handle.js";
import { User } from "../db/entities/index.js";
import { NotFoundError } from "../errors/app-errors.js";
import { CurrentRequest } from "../permissions/current-request.js";
import type { UserPrincipal } from "../permissions/principal.js";
import { AllowWhileActionsPending, RequireSignIn } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { PREFERENCES } from "../preferences/preference-catalog.js";
import { PreferenceService } from "../preferences/preference.service.js";
import { PrincipalResolver } from "./principal-resolver.js";

const languageSchema = z.object({ language: PREFERENCES.language.schema.nullable() }).strict();
const menuStatusSchema = z.object({ menuStatus: PREFERENCES.menuStatus.schema }).strict();

export interface ProfileView {
  readonly username: string;
  readonly displayName: string;
  readonly email: string | null;
  /** Whether the user confirmed they receive mail at `email`. */
  readonly emailVerified: boolean;
  readonly source: string;
  readonly sessionMethod: string;
  readonly language: string | null;
  /** Whether app status badges show on menu icons (matters only with menu.status). */
  readonly menuStatus: boolean;
}

@Controller("api/me")
@AllowWhileActionsPending()
@RequireSignIn()
export class ProfileController {
  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(PreferenceService) private readonly preferences: PreferenceService,
  ) {}

  @Get("profile")
  public async profile(@CurrentRequest() request: Request): Promise<ProfileView> {
    const principal = await this.user(request);
    const user = await this.database.fork().findOne(User, { id: principal.userId });
    if (user === null) {
      throw new NotFoundError("User not found.");
    }
    return {
      username: user.username,
      displayName: user.displayName,
      email: user.email ?? null,
      emailVerified: user.emailVerifiedAt != null,
      source: user.source,
      sessionMethod: principal.sessionMethod,
      language: (await this.preferences.stored(user.id)).language ?? null,
      menuStatus: (await this.preferences.stored(user.id)).menuStatus ?? (await this.preferences.defaults()).menuStatus,
    };
  }

  @Put("language")
  @HttpCode(204)
  public async setLanguage(@Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(languageSchema, body);
    const principal = await this.user(request);
    await this.preferences.set(principal.userId, { language: input.language });
  }

  /** Show or hide apps' up/down badges on menu icons (a preference; the badges themselves need menu.status). */
  @Put("menu-status")
  @HttpCode(204)
  public async setMenuStatus(@Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(menuStatusSchema, body);
    const principal = await this.user(request);
    await this.preferences.set(principal.userId, { menuStatus: input.menuStatus });
  }

  private async user(request: Request): Promise<UserPrincipal> {
    const principal = await this.principals.resolve(request);
    if (principal.kind !== "user") {
      throw new Error("Guard let a guest through to an account route.");
    }
    return principal;
  }
}
