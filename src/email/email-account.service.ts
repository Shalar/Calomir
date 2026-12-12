/**
 * Purpose: Email-based account flows: confirming an address, changing it, and resetting a forgotten password.
 * Responsibilities: Send a confirmation link to a user's own address and confirm it; change one's own address
 *                   (current password, confirmation on the new address, a notice to the old one); "Forgot your
 *                   password?" (the same answer whether or not the account exists, rate-limited) and the reset itself
 *                   (the user's password policy applies, and their sessions end).
 * Public APIs: EmailAccountService
 * Dependencies: @nestjs/common, ../db, ../auth (UserAdminService, PasswordHasher, auth/email-address), ./email.service,
 *               ./email-tokens, ../errors/app-errors
 * Notes: Only local accounts: single sign-on users manage these at their provider. A reset needs a confirmed address,
 *        so a password can only be reset through an address its owner proved they receive mail at. Two-factor
 *        sign-in is unchanged by a reset (recovery codes remain the way back for a lost device).
 */
import { Inject, Injectable, Logger } from "@nestjs/common";
import { PasswordHasher } from "../auth/password-hasher.js";
import { sameEmail } from "../auth/email-address.js";
import { UserAdminService } from "../auth/user-admin.service.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { EmailToken, User } from "../db/entities/index.js";
import { ConflictError, InvalidInputError, TooManyRequestsError, VerificationFailedError } from "../errors/app-errors.js";
import { EmailService } from "./email.service.js";
import { EmailTokenService } from "./email-tokens.js";

const WINDOW_MS = 15 * 60_000;
const MAX_PER_LOGIN = 3;
const MAX_PER_IP = 20;

@Injectable()
export class EmailAccountService {
  private readonly logger = new Logger(EmailAccountService.name);
  private readonly requests = new Map<string, number[]>();

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(EmailService) private readonly email: EmailService,
    @Inject(EmailTokenService) private readonly tokens: EmailTokenService,
    @Inject(UserAdminService) private readonly users: UserAdminService,
    @Inject(PasswordHasher) private readonly hasher: PasswordHasher,
  ) {}

  /** Sends a confirmation link to the user's own (unconfirmed) address. */
  public async sendVerification(userId: string): Promise<void> {
    const user = await this.localUser(userId);
    if (user.email == null) {
      throw new ConflictError("Your account has no email address to confirm.");
    }
    if (user.emailVerifiedAt != null) {
      throw new ConflictError("Your email address is already confirmed.");
    }
    const token = await this.tokens.issue(user.id, "verify", user.email);
    await this.email.send("verify", { id: user.id, displayName: user.displayName, email: user.email }, { link: { path: "/confirm-email", token } });
  }

  /** Asks to change one's own address: checks the current password, sends a link to the new one, tells the old one. */
  public async requestChange(userId: string, currentPassword: string, newEmail: string): Promise<void> {
    const user = await this.database.fork().findOne(User, { id: userId }, { populate: ["passwordHash"] });
    if (user?.source !== "local" || (user.passwordHash ?? null) === null) {
      throw new ConflictError("Your sign-in is managed elsewhere, so your email address can't be changed here.");
    }
    if (!(await this.hasher.verify(user.passwordHash ?? "", currentPassword))) {
      throw new VerificationFailedError("Your current password is wrong.");
    }
    if (sameEmail(user.email, newEmail)) {
      throw new InvalidInputError("That's already your email address.", [], [{ path: "email", code: "invalid" }]);
    }
    await this.users.assertEmailFree(newEmail, user.id);
    const token = await this.tokens.issue(user.id, "change", newEmail);
    const recipient = { id: user.id, displayName: user.displayName, email: newEmail };
    await this.email.send("change", recipient, { link: { path: "/confirm-email", token } });
    if (user.email != null) {
      await this.email.send("changedNotice", recipient, { to: user.email, email: newEmail });
    }
  }

  /** Redeems a confirmation link (for the current address, or a new one being changed to). Returns the user's id. */
  public async confirm(token: string): Promise<string> {
    let redeemed: { readonly userId: string; readonly email: string; readonly purpose: "verify" | "change" };
    try {
      redeemed = { ...(await this.tokens.redeem(token, "verify")), purpose: "verify" };
    } catch {
      redeemed = { ...(await this.tokens.redeem(token, "change")), purpose: "change" };
    }
    const user = await this.localUser(redeemed.userId);
    if (redeemed.purpose === "verify" && !sameEmail(user.email, redeemed.email)) {
      // The address changed since the link was sent: it confirms nothing any more.
      throw new VerificationFailedError("This link is invalid or has expired. Ask for a new one.");
    }
    await this.users.confirmEmail(user.id, redeemed.email);
    return user.id;
  }

  /**
   * "Forgot your password?": sends a reset link when `login` (a username or email) belongs to an enabled local
   * account with a confirmed address and email is set up. Says nothing either way; only throttling is visible.
   */
  public async forgot(login: string, ipAddress: string | undefined): Promise<void> {
    this.throttle(`login:${login.trim().toLowerCase()}`, MAX_PER_LOGIN);
    if (ipAddress !== undefined) {
      this.throttle(`ip:${ipAddress}`, MAX_PER_IP);
    }
    const needle = login.trim().toLowerCase();
    const candidates = await this.database.fork().find(User, { source: "local", disabled: false, emailVerifiedAt: { $ne: null } });
    const user = candidates.find((candidate) => candidate.username.toLowerCase() === needle || sameEmail(candidate.email, needle));
    if (user?.email == null || !(await this.email.configured())) {
      return;
    }
    try {
      const token = await this.tokens.issue(user.id, "reset", user.email);
      await this.email.send("reset", { id: user.id, displayName: user.displayName, email: user.email }, { link: { path: "/reset-password", token } });
    } catch (error: unknown) {
      // The answer stays the same; the admin sees the cause in the log (without the address or link).
      this.logger.warn(`A password reset email couldn't be sent: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }

  /** Sets a new password from a reset link. The link is used up only when the password is accepted. */
  public async reset(token: string, password: string): Promise<string> {
    const { userId } = await this.tokens.redeem(token, "reset");
    try {
      await this.users.resetForgottenPassword(userId, password);
    } catch (error: unknown) {
      // A password the policy refuses leaves the link usable for another try.
      await this.database.fork().nativeUpdate(EmailToken, { user: userId, purpose: "reset" }, { usedAt: null });
      throw error;
    }
    return userId;
  }

  private async localUser(userId: string): Promise<User> {
    const user = await this.database.fork().findOne(User, { id: userId });
    if (user?.source !== "local") {
      throw new ConflictError("Your sign-in is managed elsewhere, so email links don't apply to it.");
    }
    return user;
  }

  private throttle(key: string, max: number): void {
    const now = Date.now();
    const recent = (this.requests.get(key) ?? []).filter((at) => now - at < WINDOW_MS);
    if (recent.length >= max) {
      throw new TooManyRequestsError("Too many requests. Try again in a few minutes.");
    }
    this.requests.set(key, [...recent, now]);
  }
}
