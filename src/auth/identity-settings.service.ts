/**
 * Purpose: Changes the identity mode with guard rails against locking everyone out.
 * Responsibilities: Require an enabled OIDC provider for combined or IdP-only mode; require the admin to
 *                   be signed in through OIDC before switching to IdP-only (proving IdP sign-in works);
 *                   end local and single-user sessions when local sign-in is turned off.
 * Public APIs: IdentitySettingsService
 * Dependencies: ../db, ./identity-mode, ./session-service
 * Notes: If the IdP later breaks, the host recovery command restores access.
 */
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { OidcProvider } from "../db/entities/index.js";
import { ConflictError } from "../errors/app-errors.js";
import type { UserPrincipal } from "../permissions/principal.js";
import { IdentityModeStore, type IdentityMode } from "./identity-mode.js";
import { SessionService } from "./session-service.js";

@Injectable()
export class IdentitySettingsService {
  private readonly modes = new IdentityModeStore();

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  public async read(): Promise<IdentityMode> {
    return this.modes.read(this.database.fork());
  }

  public async change(mode: IdentityMode, actor: UserPrincipal): Promise<void> {
    const em = this.database.fork();
    if (mode !== "local" && (await em.count(OidcProvider, { enabled: true })) === 0) {
      throw new ConflictError("Add and enable an OIDC provider first.");
    }
    if (mode === "idp" && actor.sessionMethod !== "oidc" && actor.sessionMethod !== "recovery") {
      throw new ConflictError("Sign in with your identity provider first, so you know an admin can still get in after local sign-in is turned off.");
    }
    await this.modes.write(em, mode);
    if (mode === "idp") {
      await this.sessions.revokeByMethod("local");
      await this.sessions.revokeByMethod("single-user");
    }
  }
}
