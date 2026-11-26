/**
 * Purpose: Creates the first administrator, exactly once per database.
 * Responsibilities: Claim the one-time setup slot, check the password policy, create the user, add it
 *                   to administrators, mark setup complete and audit it, all in one transaction.
 * Public APIs: FirstAdminCreator, FirstAdminInput
 * Dependencies: @mikro-orm/core, ../auth/*, ../db, ../system/*
 * Notes: The claim row's primary key makes a second first admin impossible, even across restarts,
 *        concurrent requests or several instances.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { PasswordPolicyService } from "../auth/password-policy.js";
import type { PasswordHasher } from "../auth/password-hasher.js";
import type { DatabaseHandle } from "../db/database-handle.js";
import { AuditEvent, GroupMember, User } from "../db/entities/index.js";
import { ConflictError, InvalidInputError } from "../errors/app-errors.js";
import { BUILTIN_GROUP_KEYS, BuiltinGroups } from "../system/builtin-groups.js";
import { SystemStateKeys, SystemStateStore } from "../system/system-state-store.js";

export interface FirstAdminInput {
  readonly username: string;
  readonly displayName: string;
  readonly email: string | undefined;
  readonly password: string;
}

export class FirstAdminCreator {
  private readonly state = new SystemStateStore();
  private readonly groups = new BuiltinGroups();
  private readonly policies = new PasswordPolicyService();

  public constructor(private readonly hasher: PasswordHasher) {}

  public async isSetupComplete(database: DatabaseHandle): Promise<boolean> {
    return (await this.state.read(database.fork(), SystemStateKeys.setupCompletedAt, z.string())) !== undefined;
  }

  public async create(database: DatabaseHandle, input: FirstAdminInput): Promise<string> {
    const policy = await this.policies.load(database.fork());
    const issues = PasswordPolicyService.check(policy, input.password, input.username);
    if (issues.length > 0) {
      throw new InvalidInputError("The password doesn't meet the password policy.", issues);
    }
    const passwordHash = await this.hasher.hash(input.password);
    await this.groups.ensure(database.fork());

    return database.fork().transactional(async (em) => {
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
      const administrators = await this.groups.idOf(em, BUILTIN_GROUP_KEYS.administrators);
      await em.insert(GroupMember, { id: randomUUID(), group: administrators, user: userId, source: "local" });
      await this.state.write(em, SystemStateKeys.setupCompletedAt, now.toISOString());
      await em.insert(AuditEvent, {
        id: randomUUID(),
        occurredAt: now,
        actorUserId: null,
        actorLabel: "setup",
        action: "setup.complete",
        target: userId,
        details: { firstAdmin: input.username },
        ipAddress: null,
      });
      return userId;
    });
  }
}
