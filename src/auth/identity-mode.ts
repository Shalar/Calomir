/**
 * Purpose: The instance's identity mode: local accounts only, local plus OIDC, or IdP only.
 * Responsibilities: Read and store the mode in system state, with zod validation.
 * Public APIs: IdentityModeStore, IdentityMode, IDENTITY_MODES
 * Dependencies: zod, ../system/system-state-store
 * Notes: Rules for changing it (an enabled provider, an OIDC admin session for IdP-only) live in
 *        IdentitySettingsService.
 */
import { z } from "zod";
import type { Em } from "../db/database-handle.js";
import { SystemStateStore } from "../system/system-state-store.js";

export const IDENTITY_MODES = ["local", "combined", "idp"] as const;
export type IdentityMode = (typeof IDENTITY_MODES)[number];

const KEY = "auth.identityMode";

export class IdentityModeStore {
  private readonly state = new SystemStateStore();

  public async read(em: Em): Promise<IdentityMode> {
    return (await this.state.read(em, KEY, z.enum(IDENTITY_MODES))) ?? "local";
  }

  public async write(em: Em, mode: IdentityMode): Promise<void> {
    await this.state.write(em, KEY, mode);
  }
}
