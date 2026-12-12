/**
 * Purpose: Unit tests for the sign-in throttle.
 * Responsibilities: Refuses a username or address over its limit, forgets a username after a success, and holds a
 *                   bounded number of windows however many usernames are tried (expired ones go first).
 * Dependencies: vitest, ../../src/auth/login-throttle
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoginThrottle, MAX_ENTRIES } from "../../src/auth/login-throttle.js";

describe("LoginThrottle", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("refuses a username after ten failures until a success", () => {
    const throttle = new LoginThrottle();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      throttle.assertAllowed("Ann", undefined);
      throttle.recordFailure("Ann", undefined);
    }
    expect(() => { throttle.assertAllowed("ann", undefined); }).toThrow(/Too many/);
    throttle.recordSuccess("ann");
    expect(() => { throttle.assertAllowed("ann", undefined); }).not.toThrow();
  });

  it("holds at most MAX_ENTRIES windows, however many usernames are tried", () => {
    const throttle = new LoginThrottle();
    for (let index = 0; index < MAX_ENTRIES + 500; index += 1) {
      throttle.recordFailure(`user-${String(index)}`, undefined);
    }
    expect(throttle.size).toBeLessThanOrEqual(MAX_ENTRIES);
    // The newest windows are kept.
    for (let attempt = 0; attempt < 9; attempt += 1) {
      throttle.recordFailure(`user-${String(MAX_ENTRIES + 499)}`, undefined);
    }
    expect(() => { throttle.assertAllowed(`user-${String(MAX_ENTRIES + 499)}`, undefined); }).toThrow(/Too many/);
  });

  it("sweeps expired windows when full, keeping live ones", () => {
    vi.useFakeTimers();
    const throttle = new LoginThrottle();
    for (let index = 0; index < MAX_ENTRIES - 1; index += 1) {
      throttle.recordFailure(`old-${String(index)}`, undefined);
    }
    vi.advanceTimersByTime(10 * 60 * 1000);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      throttle.recordFailure("target", undefined);
    }
    expect(throttle.size).toBe(MAX_ENTRIES);
    // The flood's windows are over, the target's isn't: the next new window sweeps only the expired ones.
    vi.advanceTimersByTime(6 * 60 * 1000);
    throttle.recordFailure("newcomer", undefined);
    expect(throttle.size).toBe(2);
    expect(() => { throttle.assertAllowed("target", undefined); }).toThrow(/Too many/);
  });
});
