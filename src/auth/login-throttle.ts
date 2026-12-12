/**
 * Purpose: Slows down password guessing against local sign-in.
 * Responsibilities: Count recent failures per username and per client IP, and refuse attempts over the limit.
 * Public APIs: LoginThrottle
 * Dependencies: @nestjs/common, ../errors/app-errors
 * Notes: In-memory, per process. That's enough for one container; a shared store can replace it later. Holds at
 *        most MAX_ENTRIES windows: when full, expired ones are swept, and if it's still full the oldest goes (Map
 *        order is the order windows started). Pushing out someone's live window takes that many failed sign-ins
 *        from many addresses within the window, each address held to MAX_FAILURES_PER_IP.
 */
import { Injectable } from "@nestjs/common";
import { TooManyRequestsError } from "../errors/app-errors.js";

interface Window {
  count: number;
  startedAt: number;
}

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES_PER_USERNAME = 10;
const MAX_FAILURES_PER_IP = 50;
/** About 100 bytes each, so a few MB at most. */
export const MAX_ENTRIES = 50_000;

@Injectable()
export class LoginThrottle {
  private readonly failures = new Map<string, Window>();

  public assertAllowed(username: string, ipAddress: string | undefined): void {
    if (this.countFor(LoginThrottle.userKey(username)) >= MAX_FAILURES_PER_USERNAME ||
        (ipAddress !== undefined && this.countFor(LoginThrottle.ipKey(ipAddress)) >= MAX_FAILURES_PER_IP)) {
      throw new TooManyRequestsError("Too many failed sign-in attempts. Try again in a few minutes.");
    }
  }

  public recordFailure(username: string, ipAddress: string | undefined): void {
    this.bump(LoginThrottle.userKey(username));
    if (ipAddress !== undefined) {
      this.bump(LoginThrottle.ipKey(ipAddress));
    }
  }

  public recordSuccess(username: string): void {
    this.failures.delete(LoginThrottle.userKey(username));
  }

  private countFor(key: string): number {
    const window = this.failures.get(key);
    if (window === undefined) {
      return 0;
    }
    if (Date.now() - window.startedAt > WINDOW_MS) {
      this.failures.delete(key);
      return 0;
    }
    return window.count;
  }

  private bump(key: string): void {
    const current = this.countFor(key);
    const existing = this.failures.get(key);
    if (existing === undefined) {
      this.makeRoom();
    }
    this.failures.set(key, { count: current + 1, startedAt: existing?.startedAt ?? Date.now() });
  }

  /** Number of windows held (for tests). */
  public get size(): number {
    return this.failures.size;
  }

  private makeRoom(): void {
    if (this.failures.size < MAX_ENTRIES) {
      return;
    }
    const now = Date.now();
    for (const [key, window] of this.failures) {
      if (now - window.startedAt > WINDOW_MS) {
        this.failures.delete(key);
      }
    }
    for (const key of this.failures.keys()) {
      if (this.failures.size < MAX_ENTRIES) {
        break;
      }
      this.failures.delete(key);
    }
  }

  private static userKey(username: string): string {
    return `u:${username.toLowerCase()}`;
  }

  private static ipKey(ipAddress: string): string {
    return `ip:${ipAddress}`;
  }
}
