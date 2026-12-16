/**
 * Purpose: Limits on widgets' cameras and videos, with optional environment overrides.
 * Responsibilities: The defaults (4 streams at once per viewer, 20 per widget, no cap on total relay bandwidth), and
 *                   reading MEDIA_STREAMS_PER_VIEWER, MEDIA_STREAMS_PER_WIDGET and MEDIA_MAX_MBPS, refusing invalid
 *                   values at startup with a clear message.
 * Public APIs: MediaLimits, DEFAULT_MEDIA_LIMITS, MEDIA_LIMITS, MEDIA_LIMITS_ENV, readMediaLimits
 * Dependencies: ../errors/app-errors
 * Notes: docs/environment-variables.md describes these; keep it in step. A viewer is a signed-in person (all their
 *        devices together) or, signed out, an address.
 */
import { InvalidEnvironmentError } from "../errors/app-errors.js";

export interface MediaLimits {
  /** Cameras and videos one viewer may watch at once. */
  readonly streamsPerViewer: number;
  /** Cameras and videos one widget may be showing at once, to everyone together. */
  readonly streamsPerWidget: number;
  /** Bytes a second all media relayed by Calomir may take together; undefined for no cap. */
  readonly maxBytesPerSecond: number | undefined;
}

export const DEFAULT_MEDIA_LIMITS: MediaLimits = { streamsPerViewer: 4, streamsPerWidget: 20, maxBytesPerSecond: undefined };

/** Injection token for the configured limits. */
export const MEDIA_LIMITS = Symbol("MEDIA_LIMITS");

export const MEDIA_LIMITS_ENV = {
  perViewer: "MEDIA_STREAMS_PER_VIEWER",
  perWidget: "MEDIA_STREAMS_PER_WIDGET",
  maxMbps: "MEDIA_MAX_MBPS",
} as const;

function whole(environment: NodeJS.ProcessEnv, name: string, fallback: number, max: number): number {
  const text = environment[name]?.trim() ?? "";
  if (text === "") {
    return fallback;
  }
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new InvalidEnvironmentError(`Invalid environment variable: ${name} must be a whole number from 1 to ${String(max)}, not "${text}".`);
  }
  return value;
}

export function readMediaLimits(environment: NodeJS.ProcessEnv): MediaLimits {
  const mbps = environment[MEDIA_LIMITS_ENV.maxMbps]?.trim() ?? "";
  const megabits = mbps === "" ? undefined : Number(mbps);
  if (megabits !== undefined && !(Number.isFinite(megabits) && megabits > 0 && megabits <= 100_000)) {
    throw new InvalidEnvironmentError(`Invalid environment variable: ${MEDIA_LIMITS_ENV.maxMbps} must be a number of megabits a second above 0 (up to 100000), not "${mbps}".`);
  }
  return {
    streamsPerViewer: whole(environment, MEDIA_LIMITS_ENV.perViewer, DEFAULT_MEDIA_LIMITS.streamsPerViewer, 1000),
    streamsPerWidget: whole(environment, MEDIA_LIMITS_ENV.perWidget, DEFAULT_MEDIA_LIMITS.streamsPerWidget, 100_000),
    maxBytesPerSecond: megabits === undefined ? undefined : Math.round((megabits * 1_000_000) / 8),
  };
}
