/**
 * Purpose: Works out which principal a request acts as.
 * Responsibilities: Turn the session cookie into a UserPrincipal (revalidating OIDC sessions with the IdP
 *                   when due), apply single-user auto-login when every condition holds, or fall back to
 *                   Guest. Memoized per request; resolveFresh re-checks for long-lived streams; stillSignedIn
 *                   re-checks a principal (by its session) for work that outlives its request.
 * Public APIs: PrincipalResolver
 * Dependencies: express types, ./session-cookie, ./session-service, ./oidc/session-revalidator,
 *               ./single-user-access, ../audit/audit-log
 * Notes: Never trusts user IDs or groups from the request body or headers, only the session.
 */
import { Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { AuditLog } from "../audit/audit-log.js";
import { GUEST_PRINCIPAL, type Principal } from "../permissions/principal.js";
import { SessionRevalidator } from "./oidc/session-revalidator.js";
import { readSessionCookie } from "./session-cookie.js";
import { SessionService } from "./session-service.js";
import { SingleUserAccess } from "./single-user-access.js";

const AUTO_LOGIN_AUDIT_INTERVAL_MS = 60 * 60 * 1000;

@Injectable()
export class PrincipalResolver {
  private readonly resolved = new WeakMap<Request, Promise<Principal>>();
  private readonly lastAutoLoginAudit = new Map<string, number>();

  public constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(SessionRevalidator) private readonly revalidator: SessionRevalidator,
    @Inject(SingleUserAccess) private readonly singleUser: SingleUserAccess,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  public async resolve(request: Request): Promise<Principal> {
    let pending = this.resolved.get(request);
    if (pending === undefined) {
      pending = this.lookup(request);
      this.resolved.set(request, pending);
    }
    return pending;
  }

  /** Resolves again, ignoring the per-request memo: for long-lived requests such as event streams. */
  public async resolveFresh(request: Request): Promise<Principal> {
    return this.lookup(request);
  }

  /**
   * The principal of a session (by id) or a single-user auto-login (by user, with no session id), if it's still
   * signed in; else undefined. Not from a request, and never extending anything: for work a request started that
   * outlives it (a camera a widget watches), to check its viewer still is who they were.
   */
  public async stillSignedIn(principal: Principal): Promise<Principal | undefined> {
    if (principal.kind === "guest") {
      return principal;
    }
    if (principal.sessionId === "") {
      return principal.sessionMethod === "single-user" && (await this.sessions.isEnabledUser(principal.userId)) ? principal : undefined;
    }
    const active = await this.sessions.activeById(principal.sessionId);
    if (active?.user.id !== principal.userId) {
      return undefined;
    }
    return {
      kind: "user", userId: active.user.id, username: active.user.username, displayName: active.user.displayName, sessionId: active.sessionId, sessionMethod: active.session.method,
      ...(active.session.previewKind == null ? {} : { preview: { kind: active.session.previewKind, id: active.session.previewTarget ?? null } }),
    };
  }

  private async lookup(request: Request): Promise<Principal> {
    const token = readSessionCookie(request);
    const active = token === undefined ? undefined : await this.sessions.resolve(token);
    if (active !== undefined && (await this.revalidator.ensureValid(active))) {
      return {
        kind: "user",
        userId: active.user.id,
        username: active.user.username,
        displayName: active.user.displayName,
        sessionId: active.sessionId,
        sessionMethod: active.session.method,
        ...(active.session.previewKind == null ? {} : { preview: { kind: active.session.previewKind, id: active.session.previewTarget ?? null } }),
      };
    }
    return this.autoLogin(request);
  }

  private async autoLogin(request: Request): Promise<Principal> {
    const user = await this.singleUser.userFor(request.ip);
    if (user === undefined) {
      return GUEST_PRINCIPAL;
    }
    const principal: Principal = { kind: "user", userId: user.id, username: user.username, displayName: user.displayName, sessionId: "", sessionMethod: "single-user" };
    const ip = request.ip ?? "unknown";
    const last = this.lastAutoLoginAudit.get(ip) ?? 0;
    if (Date.now() - last > AUTO_LOGIN_AUDIT_INTERVAL_MS) {
      this.lastAutoLoginAudit.set(ip, Date.now());
      await this.audit.record({ actor: principal, action: "auth.singleUser.autoLogin", ...(request.ip === undefined ? {} : { ipAddress: request.ip }) });
    }
    return principal;
  }
}
