/**
 * Purpose: How long sign-in sessions last, with optional environment overrides.
 * Responsibilities: The defaults (14 days idle, 90 days at most, 60 minutes for recovery sessions), reading
 *                   SESSION_IDLE_TIMEOUT, SESSION_MAX_LIFETIME and SESSION_RECOVERY_LIFETIME as durations like
 *                   "14d", "12h", "30m" or "90s", and refusing invalid values at startup with a clear message.
 * Public APIs: SessionLifetime, DEFAULT_SESSION_LIFETIME, SESSION_LIFETIME, SESSION_LIFETIME_ENV, parseDuration,
 *              readSessionLifetime
 * Dependencies: ../errors/app-errors
 * Notes: docs/environment-variables.md describes these; keep it in step. The cookie's Max-Age follows these values
 *        (SessionService.cookieMaxAgeMs), so the browser forgets the cookie when the server would refuse it.
 */
import { InvalidEnvironmentError } from "../errors/app-errors.js";

export interface SessionLifetime {
  /** A session expires after this long without use. */
  readonly idleMs: number;
  /** No session lives longer than this, however often it's used. */
  readonly absoluteMs: number;
  /** Sessions opened with a host-issued recovery link. They aren't extended. */
  readonly recoveryMs: number;
  /** How often a session's last use and expiry are written (at most once per this interval). */
  readonly touchIntervalMs: number;
}

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UNITS: Readonly<Record<string, number>> = { s: SECOND_MS, m: MINUTE_MS, h: HOUR_MS, d: DAY_MS };
/** Ten years: longer is surely a typo, and keeps dates well inside what databases store. */
const LONGEST_MS = 3650 * DAY_MS;
const SHORTEST_MS = MINUTE_MS;

/** Injection token for the configured lifetimes. */
export const SESSION_LIFETIME = Symbol("SESSION_LIFETIME");

export const SESSION_LIFETIME_ENV = {
  idle: "SESSION_IDLE_TIMEOUT",
  absolute: "SESSION_MAX_LIFETIME",
  recovery: "SESSION_RECOVERY_LIFETIME",
} as const;

/** Writes are spread out (at most hourly) but always happen several times within the idle timeout. */
function touchIntervalFor(idleMs: number): number {
  return Math.max(SECOND_MS, Math.min(HOUR_MS, Math.floor(idleMs / 4)));
}

export const DEFAULT_SESSION_LIFETIME: SessionLifetime = Object.freeze({
  idleMs: 14 * DAY_MS,
  absoluteMs: 90 * DAY_MS,
  recoveryMs: 60 * MINUTE_MS,
  touchIntervalMs: touchIntervalFor(14 * DAY_MS),
});

/** Milliseconds for a duration like "14d", "12h", "30m" or "90s". Throws InvalidEnvironmentError otherwise. */
export function parseDuration(name: string, value: string): number {
  const match = /^\s*(\d{1,7})\s*([smhd])\s*$/i.exec(value);
  if (match === null) {
    throw new InvalidEnvironmentError(`${name}="${value}" isn't a duration. Use a whole number and a unit: s, m, h or d (for example 14d, 12h or 30m).`);
  }
  const amount = Number(match[1]);
  const unit = UNITS[(match[2] ?? "").toLowerCase()] ?? SECOND_MS;
  const ms = amount * unit;
  if (amount <= 0) {
    throw new InvalidEnvironmentError(`${name}="${value}" must be more than zero.`);
  }
  if (ms < SHORTEST_MS || ms > LONGEST_MS) {
    throw new InvalidEnvironmentError(`${name}="${value}" must be between 1 minute and 3650 days.`);
  }
  return ms;
}

/** The lifetimes from the environment, defaults for anything unset or empty. */
export function readSessionLifetime(environment: NodeJS.ProcessEnv): SessionLifetime {
  const read = (name: string, fallback: number): number => {
    const value = environment[name];
    return value === undefined || value.trim() === "" ? fallback : parseDuration(name, value);
  };
  const idleMs = read(SESSION_LIFETIME_ENV.idle, DEFAULT_SESSION_LIFETIME.idleMs);
  const absoluteMs = read(SESSION_LIFETIME_ENV.absolute, DEFAULT_SESSION_LIFETIME.absoluteMs);
  const recoveryMs = read(SESSION_LIFETIME_ENV.recovery, DEFAULT_SESSION_LIFETIME.recoveryMs);
  if (idleMs > absoluteMs) {
    throw new InvalidEnvironmentError(
      `${SESSION_LIFETIME_ENV.idle} (${environment[SESSION_LIFETIME_ENV.idle] ?? "14d"}) can't be longer than ${SESSION_LIFETIME_ENV.absolute} (${environment[SESSION_LIFETIME_ENV.absolute] ?? "90d"}).`,
    );
  }
  return { idleMs, absoluteMs, recoveryMs, touchIntervalMs: touchIntervalFor(idleMs) };
}
