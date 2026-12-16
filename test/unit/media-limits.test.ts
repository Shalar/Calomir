/**
 * Purpose: Unit tests for widget media limits: reading them from the environment, counting streams per viewer and per
 *          widget, and the relay budget.
 * Dependencies: vitest, ../../src/config/media-limits, ../../src/widgets/host/media-sessions.service
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MEDIA_LIMITS, readMediaLimits, type MediaLimits } from "../../src/config/media-limits.js";
import { MediaSessionsService, type MediaSession } from "../../src/widgets/host/media-sessions.service.js";

/** Only the limits matter here: the rest of the service isn't used. */
const service = (limits: MediaLimits): MediaSessionsService => new (MediaSessionsService as unknown as new (...args: unknown[]) => MediaSessionsService)(limits);
const session = (viewer: MediaSession["viewer"], widget = "w1"): MediaSession => ({ viewer, widget: { id: widget } } as unknown as MediaSession);
const kid = { kind: "user", userId: "kid", username: "kid", displayName: "Kid", sessionId: "s", sessionMethod: "local" } as const;

describe("media limits", () => {
  it("come from the environment, or the defaults; bad values stop startup", () => {
    expect(readMediaLimits({})).toEqual(DEFAULT_MEDIA_LIMITS);
    expect(readMediaLimits({ MEDIA_STREAMS_PER_VIEWER: "2", MEDIA_STREAMS_PER_WIDGET: "8", MEDIA_MAX_MBPS: "80" })).toEqual({ streamsPerViewer: 2, streamsPerWidget: 8, maxBytesPerSecond: 10_000_000 });
    for (const bad of [{ MEDIA_STREAMS_PER_VIEWER: "0" }, { MEDIA_STREAMS_PER_WIDGET: "1.5" }, { MEDIA_MAX_MBPS: "-1" }, { MEDIA_MAX_MBPS: "lots" }]) {
      expect(() => readMediaLimits(bad), JSON.stringify(bad)).toThrow("Invalid environment variable");
    }
  });

  it("count streams per viewer (all their devices, or a visitor's address) and per widget, and free them once", () => {
    const media = service({ streamsPerViewer: 2, streamsPerWidget: 2, maxBytesPerSecond: undefined });
    const first = media.admit(session(kid), "10.0.0.1");
    media.admit(session(kid), "10.0.0.2");
    expect(() => media.admit(session(kid), "10.0.0.3")).toThrow("close one first");
    first();
    first();
    media.admit(session(kid), "10.0.0.3");
    expect(() => media.admit(session({ kind: "guest" }), "10.0.0.9")).toThrow("as many cameras and videos as it may");
    expect(() => media.admit(session({ kind: "guest" }, "w2"), "10.0.0.9")).not.toThrow();
  });

  describe("the relay budget", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it("lets a second's worth out, then refills as time passes", () => {
      const media = service({ ...DEFAULT_MEDIA_LIMITS, maxBytesPerSecond: 1000 });
      vi.advanceTimersByTime(1000);
      expect(media.spend(600)).toBe(true);
      expect(media.spend(600)).toBe(false);
      vi.advanceTimersByTime(300);
      expect(media.spend(600)).toBe(true);
      expect(service(DEFAULT_MEDIA_LIMITS).spend(10_000_000)).toBe(true);
    });
  });
});
