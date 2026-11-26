/**
 * Purpose: Works out which principal a request acts as.
 * Responsibilities: Turn the session cookie into a UserPrincipal, or fall back to Guest; memoize per request.
 * Public APIs: PrincipalResolver
 * Dependencies: express types, ./session-cookie, ./session-service, ../permissions/principal
 * Notes: Never trusts user IDs or groups from the request body or headers, only the session.
 */
import { Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { GUEST_PRINCIPAL, type Principal } from "../permissions/principal.js";
import { readSessionCookie } from "./session-cookie.js";
import { SessionService } from "./session-service.js";

@Injectable()
export class PrincipalResolver {
  private readonly resolved = new WeakMap<Request, Promise<Principal>>();

  public constructor(@Inject(SessionService) private readonly sessions: SessionService) {}

  public async resolve(request: Request): Promise<Principal> {
    let pending = this.resolved.get(request);
    if (pending === undefined) {
      pending = this.lookup(request);
      this.resolved.set(request, pending);
    }
    return pending;
  }

  private async lookup(request: Request): Promise<Principal> {
    const token = readSessionCookie(request);
    if (token === undefined) {
      return GUEST_PRINCIPAL;
    }
    const session = await this.sessions.resolve(token);
    if (session === undefined) {
      return GUEST_PRINCIPAL;
    }
    return {
      kind: "user",
      userId: session.user.id,
      username: session.user.username,
      displayName: session.user.displayName,
      sessionId: session.sessionId,
    };
  }
}
