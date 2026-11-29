/**
 * Purpose: Unit tests for session lifetimes and their environment overrides.
 * Responsibilities: Defaults, duration parsing, refusing bad values with a message naming the variable, the idle
 *                   limit within the absolute one, the write interval, and readRuntimeSettings reporting bad values.
 * Dependencies: vitest, src/config/session-lifetime, src/config/runtime-settings
 */
import { describe, expect, it } from "vitest";
import { readRuntimeSettings } from "../../src/config/runtime-settings.js";
import { DEFAULT_SESSION_LIFETIME, parseDuration, readSessionLifetime } from "../../src/config/session-lifetime.js";
import { InvalidEnvironmentError } from "../../src/errors/app-errors.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

describe("session lifetimes", () => {
  it("keeps the defaults when nothing is set (or a value is empty)", () => {
    expect(readSessionLifetime({})).toEqual(DEFAULT_SESSION_LIFETIME);
    expect(readSessionLifetime({ SESSION_IDLE_TIMEOUT: " " })).toEqual(DEFAULT_SESSION_LIFETIME);
    expect(DEFAULT_SESSION_LIFETIME).toMatchObject({ idleMs: 14 * DAY, absoluteMs: 90 * DAY, recoveryMs: 60 * MINUTE, touchIntervalMs: 60 * MINUTE });
  });

  it("reads each override", () => {
    expect(readSessionLifetime({ SESSION_IDLE_TIMEOUT: "12h", SESSION_MAX_LIFETIME: "7d", SESSION_RECOVERY_LIFETIME: "15m" }))
      .toMatchObject({ idleMs: 12 * 60 * MINUTE, absoluteMs: 7 * DAY, recoveryMs: 15 * MINUTE });
  });

  it("parses s, m, h and d, in either case", () => {
    expect(parseDuration("X", "90s")).toBe(90_000);
    expect(parseDuration("X", "30M")).toBe(30 * MINUTE);
    expect(parseDuration("X", " 2h ")).toBe(120 * MINUTE);
    expect(parseDuration("X", "14d")).toBe(14 * DAY);
  });

  it.each([
    ["14", "isn't a duration"],
    ["14 days", "isn't a duration"],
    ["1.5h", "isn't a duration"],
    ["-5m", "isn't a duration"],
    ["0d", "more than zero"],
    ["30s", "between 1 minute and 3650 days"],
    ["3651d", "between 1 minute and 3650 days"],
  ])("refuses %j, naming the variable", (value, message) => {
    expect(() => readSessionLifetime({ SESSION_MAX_LIFETIME: value })).toThrow(InvalidEnvironmentError);
    expect(() => readSessionLifetime({ SESSION_MAX_LIFETIME: value })).toThrow(new RegExp(`SESSION_MAX_LIFETIME.*${message}`));
  });

  it("refuses an idle timeout longer than the maximum lifetime", () => {
    expect(() => readSessionLifetime({ SESSION_IDLE_TIMEOUT: "100d" })).toThrow(/SESSION_IDLE_TIMEOUT \(100d\) can't be longer than SESSION_MAX_LIFETIME \(90d\)/);
  });

  it("writes last use often enough for short idle timeouts", () => {
    expect(readSessionLifetime({ SESSION_IDLE_TIMEOUT: "20m" }).touchIntervalMs).toBe(5 * MINUTE);
  });

  it("reports any bad variable as InvalidEnvironmentError", () => {
    expect(() => readRuntimeSettings({ PORT: "eighty" })).toThrow(InvalidEnvironmentError);
    expect(() => readRuntimeSettings({ PORT: "eighty" })).toThrow(/PORT/);
    expect(readRuntimeSettings({ SESSION_RECOVERY_LIFETIME: "30m" }).sessionLifetime.recoveryMs).toBe(30 * MINUTE);
  });
});
