/**
 * Purpose: Unit tests for video files: telling MP4 and WebM from anything else by their first bytes, and which byte
 *          ranges a request may ask the service for.
 * Dependencies: vitest, ../../src/widgets/host/media-video
 */
import { describe, expect, it } from "vitest";
import { rangeOf, videoType } from "../../src/widgets/host/media-video.js";

describe("video files", () => {
  it("are MP4 or WebM by their first bytes, never by what they're called", () => {
    expect(videoType(Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypisom"), Buffer.alloc(8)]))).toBe("video/mp4");
    expect(videoType(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]))).toBe("video/webm");
    expect(videoType(Buffer.from("<!doctype html><script>alert(1)</script>"))).toBeUndefined();
    expect(videoType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBeUndefined();
    expect(videoType(new Uint8Array(0))).toBeUndefined();
  });

  it("pass on one plain byte range, and nothing else", () => {
    expect(rangeOf("bytes=0-")).toBe("bytes=0-");
    expect(rangeOf("bytes=500-599")).toBe("bytes=500-599");
    expect(rangeOf("bytes=-100")).toBe("bytes=-100");
    for (const odd of [undefined, "", "bytes=-", "bytes=0-1,5-9", "items=0-5", "bytes=0-1\r\nX: y", "bytes=a-b"]) {
      expect(rangeOf(odd), String(odd)).toBeUndefined();
    }
  });
});
