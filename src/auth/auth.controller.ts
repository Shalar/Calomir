/**
 * Purpose: HTTP routes for signing in and out: local password (+ TOTP), recovery links, and "who am I".
 * Responsibilities: Validate input, call the sign-in services, manage the cookie, report sign-in options and
 *                   notices to the UI, and audit each outcome.
 * Public APIs: AuthController (POST /api/auth/login, /api/auth/login/mfa, /api/auth/recover, /api/auth/logout;
 *              GET /api/auth/options, /api/me)
 * Dependencies: @nestjs/common, zod, ./local-login.service, ./recovery.service, ./principal-resolver, ../audit
 * Notes: All routes are public: guests must be able to sign in and to ask who they are.
 */
import { Body, Controller, Get, HttpCode, Inject, Post, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { Group } from "../db/entities/group.entity.js";
import { OidcProvider } from "../db/entities/oidc-provider.entity.js";
import { UserIdentity } from "../db/entities/user-identity.entity.js";
import { User, type UserSource } from "../db/entities/user.entity.js";
import { EmailSettingsStore } from "../email/email-settings.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { PreferenceService } from "../preferences/preference.service.js";
import { UnauthenticatedError } from "../errors/app-errors.js";
import { clientInfoOf } from "../http/client-info.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { PermissionResolver } from "../permissions/permission-resolver.js";
import { permissionsCarriedBy } from "../permissions/permission-delegation.js";
import { GUEST_PRINCIPAL, type Preview, type Principal } from "../permissions/principal.js";
import { AllowDuringPreview, AllowWhileActionsPending, Public } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { IdentityModeStore, type IdentityMode } from "./identity-mode.js";
import { LocalLoginService } from "./local-login.service.js";
import { markAutoSignInTried } from "./oidc/auto-sign-in.js";
import { OidcLoginService } from "./oidc/oidc-login.service.js";
import { SignInOrderService } from "./oidc/sign-in-order.service.js";
import { PrincipalResolver } from "./principal-resolver.js";
import { RecoveryService } from "./recovery.service.js";
import { clearSessionCookie, writeSessionCookie } from "./session-cookie.js";
import { SessionService } from "./session-service.js";
import { SingleUserAccess } from "./single-user-access.js";
import { RequiredActionsService, type RequiredActions } from "./required-actions.js";

const loginSchema = z.object({ username: z.string().trim().min(1).max(128), password: z.string().min(1).max(1024) }).strict();
const mfaSchema = z.object({ challenge: z.string().min(1).max(128), code: z.string().trim().min(1).max(32) }).strict();
const recoverSchema = z.object({ token: z.string().min(1).max(128) }).strict();

export type Notice = "singleUserAutoLogin" | "recoverySession";

export interface MeResponse {
  readonly principal:
    | { readonly kind: "guest" }
    | {
      readonly kind: "user"; readonly id: string; readonly username: string; readonly displayName: string; readonly sessionMethod: string;
      /** Where the account lives: "local", or "oidc" when a provider manages its sign-in, password and two-factor sign-in. */
      readonly source: UserSource;
      /** The display names of the providers this account is linked to (empty for local accounts). */
      readonly providers: readonly string[];
    };
  readonly permissions: readonly string[];
  readonly notices: readonly Notice[];
  /** What the user must do before anything else (change password, set up two-factor sign-in). */
  readonly requiredActions: RequiredActions;
  /** The user's own interface language; null for guests and for "automatic" (device language, else the default). */
  readonly language: string | null;
  /** The instance default language (Guest's preference): used when the device's language isn't supported. */
  readonly defaultLanguage: string;
  /** Whether to show apps' up/down badges on menu icons: needs menu.status, then the user's preference (default on). */
  readonly menuStatus: boolean;
  /** "See as": whose view this session is previewing (read only), or null. */
  readonly preview: { readonly kind: "group" | "user" | "guest"; readonly id: string | null; readonly name: string } | null;
}

export type LoginResponse = MeResponse | { readonly mfaRequired: true; readonly challenge: string };

export interface SignInOptions {
  readonly mode: IdentityMode;
  readonly localLogin: boolean;
  /** The enabled providers, in sign-in order. */
  readonly providers: readonly { readonly slug: string; readonly displayName: string }[];
  /** Every method in sign-in order, Local accounts included: the sign-in page shows them this way. */
  readonly methods: readonly ({ readonly kind: "provider"; readonly slug: string; readonly displayName: string } | { readonly kind: "local" })[];
  /** Whether any provider is tried automatically (it sits above Local accounts). */
  readonly automatic: boolean;
  /** Whether "Forgot your password?" can work: email is set up and switched on. */
  readonly passwordReset: boolean;
}

export interface LogoutResponse {
  /** Where to send the browser to sign out of the provider too; absent when there's nothing to do there. */
  readonly endSessionUrl?: string;
}

@Controller("api")
@AllowWhileActionsPending()
export class AuthController {
  private readonly modes = new IdentityModeStore();

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(LocalLoginService) private readonly localLogin: LocalLoginService,
    @Inject(RecoveryService) private readonly recovery: RecoveryService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
    @Inject(SignInOrderService) private readonly order: SignInOrderService,
    @Inject(OidcLoginService) private readonly oidcLogin: OidcLoginService,
    @Inject(SingleUserAccess) private readonly singleUser: SingleUserAccess,
    @Inject(AuditLog) private readonly audit: AuditLog,
    @Inject(RequiredActionsService) private readonly requiredActions: RequiredActionsService,
    @Inject(PreferenceService) private readonly preferences: PreferenceService,
    @Inject(EmailSettingsStore) private readonly emailSettings: EmailSettingsStore,
  ) {}

  @Public()
  @Get("auth/options")
  public async options(): Promise<SignInOptions> {
    const em = this.database.fork();
    const mode = await this.modes.read(em);
    const methods = (await this.order.methods(em)).map((method) => (method.kind === "local" ? method : { kind: method.kind, slug: method.slug, displayName: method.displayName }));
    return {
      mode, localLogin: mode !== "idp", methods, automatic: (await this.order.automatic(em)).length > 0,
      passwordReset: mode !== "idp" && (await this.emailSettings.smtp()) !== undefined,
      providers: methods.flatMap((method) => (method.kind === "provider" ? [{ slug: method.slug, displayName: method.displayName }] : [])),
    };
  }

  @Public()
  @Post("auth/login")
  @HttpCode(200)
  public async login(@Body() body: unknown, @CurrentRequest() request: Request, @Res({ passthrough: true }) response: Response): Promise<LoginResponse> {
    const input = parseInput(loginSchema, body);
    const client = clientInfoOf(request);
    try {
      const result = await this.localLogin.login(input.username, input.password, client);
      if (result.kind === "mfa") {
        return { mfaRequired: true, challenge: result.challenge };
      }
      return await this.opened(request, response, result.token, result.user.id, "local", result.breakGlass);
    } catch (error: unknown) {
      if (error instanceof UnauthenticatedError) {
        await this.audit.record({ actor: { kind: "guest" }, action: "auth.login.failed", target: input.username, details: { method: "local" }, ...AuthController.ip(client.ipAddress) });
      }
      throw error;
    }
  }

  @Public()
  @Post("auth/login/mfa")
  @HttpCode(200)
  public async loginMfa(@Body() body: unknown, @CurrentRequest() request: Request, @Res({ passthrough: true }) response: Response): Promise<MeResponse> {
    const input = parseInput(mfaSchema, body);
    const client = clientInfoOf(request);
    try {
      const result = await this.localLogin.completeMfa(input.challenge, input.code, client);
      return await this.opened(request, response, result.token, result.user.id, "local+totp", result.breakGlass);
    } catch (error: unknown) {
      if (error instanceof UnauthenticatedError) {
        await this.audit.record({ actor: { kind: "guest" }, action: "auth.login.failed", details: { method: "totp" }, ...AuthController.ip(client.ipAddress) });
      }
      throw error;
    }
  }

  @Public()
  @Post("auth/recover")
  @HttpCode(200)
  public async recover(@Body() body: unknown, @CurrentRequest() request: Request, @Res({ passthrough: true }) response: Response): Promise<MeResponse> {
    const input = parseInput(recoverSchema, body);
    const result = await this.recovery.redeem(input.token, clientInfoOf(request));
    return this.opened(request, response, result.token, result.userId, "recovery");
  }

  @Public()
  @AllowDuringPreview()
  @Post("auth/logout")
  @HttpCode(200)
  public async logout(@CurrentRequest() request: Request, @Res({ passthrough: true }) response: Response): Promise<LogoutResponse> {
    const principal = await this.principals.resolve(request);
    let endSessionUrl: URL | undefined;
    if (principal.kind === "user" && principal.sessionId !== "") {
      // Read before revoking: the session holds the ID token the provider's sign-out wants.
      endSessionUrl = await this.oidcLogin.endSessionUrl(principal.sessionId, `${request.protocol}://${request.host}`);
      await this.sessions.revoke(principal.sessionId);
      await this.audit.record({ actor: principal, action: "auth.logout", ...AuthController.ip(request.ip) });
    }
    clearSessionCookie(request, response);
    // Signing out on purpose: don't sign this browser straight back in automatically.
    markAutoSignInTried(request, response);
    return endSessionUrl === undefined ? {} : { endSessionUrl: endSessionUrl.toString() };
  }

  @Public()
  @Get("me")
  public async me(@CurrentRequest() request: Request): Promise<MeResponse> {
    return this.describe(await this.principals.resolve(request));
  }

  /** `breakGlass`: a local sign-in by an administrator while single sign-on only is on (audited as such). */
  private async opened(request: Request, response: Response, token: string, userId: string, method: string, breakGlass = false): Promise<MeResponse> {
    const active = await this.sessions.resolve(token);
    if (active === undefined) {
      throw new UnauthenticatedError("The session could not be opened.");
    }
    writeSessionCookie(request, response, token, this.sessions.cookieMaxAgeMs(active.session.method));
    const principal: Principal = { kind: "user", userId, username: active.user.username, displayName: active.user.displayName, sessionId: active.sessionId, sessionMethod: active.session.method };
    await this.audit.record({ actor: principal, action: "auth.login", target: userId, details: { method, ...(breakGlass ? { breakGlass: true } : {}) }, ...AuthController.ip(request.ip) });
    return this.describe(principal);
  }

  private async describe(principal: Principal): Promise<MeResponse> {
    // While previewing, the interface offers what the previewed view would get (no Settings for an ordinary member,
    // say). The server still enforces the admin's own access, and refuses every change during a preview.
    const preview = principal.kind === "user" ? principal.preview : undefined;
    const effective: { has(permission: string): boolean; list(): string[] } = preview === undefined ? await this.permissions.effectiveFor(principal) : await this.previewPermissions(preview);
    const notices: Notice[] = [];
    if (principal.kind === "user" && principal.sessionMethod === "single-user" && this.singleUser.warningRequired) {
      notices.push("singleUserAutoLogin");
    }
    if (principal.kind === "user" && principal.sessionMethod === "recovery") {
      notices.push("recoverySession");
    }
    return {
      principal: principal.kind === "guest"
        ? { kind: "guest" }
        : { kind: "user", id: principal.userId, username: principal.username, displayName: principal.displayName, sessionMethod: principal.sessionMethod, ...(await this.account(principal.userId)) },
      permissions: effective.list(),
      notices,
      requiredActions: await this.requiredActions.for(principal),
      // A previewed user's own language shows too, as part of their view.
      language: principal.kind === "user" ? (await this.preferences.stored(principal.preview?.kind === "user" && principal.preview.id !== null ? principal.preview.id : principal.userId)).language ?? null : null,
      defaultLanguage: (await this.preferences.defaults()).language,
      // Guests (if Guest holds the permission) get the instance default.
      menuStatus: effective.has(Permissions.menuStatus)
        && ((principal.kind === "user" && preview?.kind !== "group" && preview?.kind !== "guest" ? (await this.preferences.stored(preview?.id ?? principal.userId)).menuStatus : undefined) ?? (await this.preferences.defaults()).menuStatus),
      preview: await this.previewOf(principal),
    };
  }

  /** The permissions of a previewed user, group (a member's: it and what it inherits) or signed-out visitor. */
  private async previewPermissions(preview: Preview): Promise<{ has(permission: string): boolean; list(): string[] }> {
    if (preview.kind === "group" && preview.id !== null) {
      const carried = await permissionsCarriedBy(this.database.fork(), preview.id);
      return { has: (permission) => carried.has(permission), list: () => [...carried].sort() };
    }
    if (preview.kind === "user" && preview.id !== null) {
      return this.permissions.effectiveFor({ kind: "user", userId: preview.id, username: "", displayName: "", sessionId: "", sessionMethod: "local" });
    }
    return this.permissions.effectiveFor(GUEST_PRINCIPAL);
  }

  /** The previewed view, with a name for the banner. */
  private async previewOf(principal: Principal): Promise<MeResponse["preview"]> {
    const preview = principal.kind === "user" ? principal.preview : undefined;
    if (preview === undefined) {
      return null;
    }
    const em = this.database.fork();
    const name = preview.id === null ? ""
      : preview.kind === "group" ? (await em.findOne(Group, { id: preview.id }))?.name ?? ""
      : (await em.findOne(User, { id: preview.id }))?.displayName ?? "";
    return { kind: preview.kind, id: preview.id, name };
  }

  /** The account's source and the providers it is linked to, so the UI only offers what can work for it. */
  private async account(userId: string): Promise<{ source: UserSource; providers: string[] }> {
    const em = this.database.fork();
    const user = await em.findOne(User, { id: userId }, { fields: ["source"] });
    const providerIds = (await em.find(UserIdentity, { user: userId }, { fields: ["provider"] })).map((identity) => identity.provider);
    const providers = providerIds.length === 0 ? [] : await em.find(OidcProvider, { id: { $in: providerIds } }, { fields: ["displayName"], orderBy: { displayName: "asc" } });
    return { source: user?.source ?? "local", providers: providers.map((provider) => provider.displayName) };
  }

  private static ip(ipAddress: string | undefined): { ipAddress?: string } {
    return ipAddress === undefined ? {} : { ipAddress };
  }
}
