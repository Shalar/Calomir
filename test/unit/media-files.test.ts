/**
 * Purpose: Unit tests for media files: telling videos (MP4, WebM) and audio (MP3, AAC, M4A, FLAC, Ogg, WAV, WebM) from
 *          anything else by their first bytes, and which byte ranges a request may ask the service for.
 * Dependencies: vitest, ../../src/widgets/host/media-files
 */
import { describe, expect, it } from "vitest";
import { fileType, rangeOf } from "../../src/widgets/host/media-files.js";

const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypM4A "), Buffer.alloc(8)]);
const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
const html = Buffer.from("<!doctype html><script>alert(1)</script>");

describe("media files", () => {
  it("are videos by their first bytes, never by what they're called", () => {
    expect(fileType(mp4, "video")).toBe("video/mp4");
    expect(fileType(webm, "video")).toBe("video/webm");
    for (const other of [html, Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("ID3\u0004"), Buffer.from("fLaC"), new Uint8Array(0)]) {
      expect(fileType(other, "video")).toBeUndefined();
    }
  });

  it("are music and audio by their first bytes", () => {
    expect(fileType(mp4, "audio")).toBe("audio/mp4");
    expect(fileType(webm, "audio")).toBe("audio/webm");
    expect(fileType(Buffer.from("ID3\u0004\u0000"), "audio")).toBe("audio/mpeg");
    expect(fileType(Buffer.from([0xff, 0xfb, 0x90, 0x64]), "audio")).toBe("audio/mpeg");
    expect(fileType(Buffer.from([0xff, 0xf1, 0x50, 0x80]), "audio")).toBe("audio/aac");
    expect(fileType(Buffer.from("fLaC\u0000\u0000\u0000\""), "audio")).toBe("audio/flac");
    expect(fileType(Buffer.from("OggS\u0000\u0002"), "audio")).toBe("audio/ogg");
    expect(fileType(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt ")]), "audio")).toBe("audio/wav");
    expect(fileType(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("AVI LIST")]), "audio")).toBeUndefined();
    expect(fileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), "audio")).toBeUndefined();
    expect(fileType(html, "audio")).toBeUndefined();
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
