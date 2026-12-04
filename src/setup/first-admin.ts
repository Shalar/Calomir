/**
 * Purpose: Creates the first administrator, exactly once per database.
 * Responsibilities: Claim the one-time setup slot, save the default password policy chosen in setup (if any),
 *                   check the password against it, create the user, store their confirmed TOTP (if set up),
 *                   add them to administrators, list the default (disabled) repositories, mark setup complete and
 *                   audit it, all in one transaction.
 * Public APIs: FirstAdminCreator, FirstAdminInput
 * Dependencies: @mikro-orm/core, ../auth/*, ../db, ../repositories/default-repositories, ../system/*
 * Notes: A passwordless admin is allowed only when the config enables single-user mode; that account
 *        signs in by single-user auto-login or the recovery command.
 *        The claim row's primary key makes a second first admin impossible, even across restarts,
 *        concurrent requests or several instances.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { PasswordPolicyService, type PasswordPolicy } from "../auth/password-policy.js";
import { newRecoveryCodes, totpSecretContext } from "../auth/totp.js";
import type { PasswordHasher } from "../auth/password-hasher.js";
import type { DatabaseHandle } from "../db/database-handle.js";
import { AuditEvent, GroupMember, User, UserMfa } from "../db/entities/index.js";
import { ConflictError, InvalidInputError } from "../errors/app-errors.js";
import { AuthzVersion } from "../permissions/authz-version.js";
import { seedDefaultRepositories } from "../repositories/default-repositories.js";
import type { SecretVault } from "../secrets/secret-vault.js";
import { BUILTIN_GROUP_KEYS, BuiltinGroups } from "../system/builtin-groups.js";
import { SystemStateKeys, SystemStateStore } from "../system/system-state-store.js";

export interface FirstAdminInput {
  readonly username: string;
  readonly displayName: string;
  readonly email: string | undefined;
  /** Undefined only for a passwordless single-user admin. */
  readonly password: string | undefined;
  /** Saved as the default policy and checked here. Omitted: the stored (or built-in) default applies. */
  readonly policy?: PasswordPolicy | undefined;
  /** A TOTP secret already confirmed with a code during setup, and that code's time step. */
  readonly totp?: { readonly secret: string; readonly lastUsedStep: number } | undefined;
}

export interface FirstAdminCreated {
  readonly userId: string;
  /** Shown once, when two-factor sign-in was set up. */
  readonly recoveryCodes: readonly string[];
}

export class FirstAdminCreator {
  private readonly state = new SystemStateStore();
  private readonly groups = new BuiltinGroups();
  private readonly policies = new PasswordPolicyService();
  private readonly authzVersion = new AuthzVersion();

  /** `vault` encrypts a TOTP secret from setup; without it, setup can't include two-factor sign-in. */
  public constructor(private readonly hasher: PasswordHasher, private readonly vault?: SecretVault) {}

  public async isSetupComplete(database: DatabaseHandle): Promise<boolean> {
    return (await this.state.read(database.fork(), SystemStateKeys.setupCompletedAt, z.string())) !== undefined;
  }

  /**
   * The checks that need no database: password present (unless single-user), meets the policy, and two-factor
   * sign-in set up if the policy requires it. Needs `input.policy`; create() runs it with the stored one otherwise.
   */
  public static precheck(input: FirstAdminInput & { readonly policy: PasswordPolicy }, allowPasswordless: boolean): void {
    if (input.password === undefined) {
      if (!allowPasswordless) {
        throw new InvalidInputError("A password is required.", ["A password is required unless single-user mode is enabled."]);
      }
      if (input.totp !== undefined) {
        throw new InvalidInputError("Two-factor sign-in needs a password.", ["Set a password to use two-factor sign-in."]);
      }
      return;
    }
    const issues = PasswordPolicyService.check(input.policy, input.password, { username: input.username, displayName: input.displayName });
    if (issues.length > 0) {
      throw new InvalidInputError("The password doesn't meet the password policy.", issues);
    }
    if (input.policy.requireMfa && input.totp === undefined) {
      throw new InvalidInputError("The password policy requires two-factor sign-in.", ["Set up two-factor sign-in: the password policy requires it."]);
    }
  }

  public async create(database: DatabaseHandle, input: FirstAdminInput, allowPasswordless: boolean): Promise<FirstAdminCreated> {
    const policy = input.policy ?? await this.policies.load(database.fork());
    FirstAdminCreator.precheck({ ...input, policy }, allowPasswordless);
    if (input.totp !== undefined && this.vault === undefined) {
      throw new ConflictError("Two-factor sign-in can't be set up here.");
    }
    const passwordHash = input.password === undefined ? null : await this.hasher.hash(input.password);
    await this.groups.ensure(database.fork());

    return database.fork().transactional(async (em) => {
      await this.authzVersion.bumpLocked(em);
      const claimed = await this.state.claim(em, SystemStateKeys.firstAdminClaim, { at: new Date().toISOString() });
      if (!claimed) {
        throw new ConflictError("The first administrator has already been created.");
      }
      const userId = randomUUID();
      const now = new Date();
      await em.insert(User, {
        id: userId,
        username: input.username,
        displayName: input.displayName,
        email: input.email ?? null,
        passwordHash,
        source: "local",
        disabled: false,
        createdAt: now,
        updatedAt: now,
      });
      if (input.policy !== undefined) {
        await this.policies.save(em, input.policy);
      }
      let recoveryCodes: readonly string[] = [];
      if (input.totp !== undefined && this.vault !== undefined) {
        const fresh = newRecoveryCodes();
        recoveryCodes = fresh.codes;
        await em.insert(UserMfa, {
          user: userId,
          secretCiphertext: this.vault.encrypt(input.totp.secret, totpSecretContext(userId)),
          confirmedAt: now,
          recoveryCodeHashes: fresh.hashes,
          lastUsedStep: input.totp.lastUsedStep,
        });
      }
      const administrators = await this.groups.idOf(em, BUILTIN_GROUP_KEYS.administrators);
      await em.insert(GroupMember, { id: randomUUID(), group: administrators, user: userId, source: "local" });
      await seedDefaultRepositories(em, now);
      await this.state.write(em, SystemStateKeys.setupCompletedAt, now.toISOString());
      await em.insert(AuditEvent, {
        id: randomUUID(),
        occurredAt: now,
        actorUserId: null,
        actorLabel: "setup",
        action: "setup.complete",
        target: userId,
        details: { firstAdmin: input.username, passwordPolicySet: input.policy !== undefined, mfa: input.totp !== undefined },
        ipAddress: null,
      });
      return { userId, recoveryCodes };
    });
  }
}
