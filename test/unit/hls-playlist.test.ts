/**
 * Purpose: Unit tests for HLS playlists: kept and dropped tags, every address resolved and handed over to be
 *          rewritten, and segments told apart by their first bytes.
 * Dependencies: vitest, ../../src/widgets/host/hls-playlist
 */
import { describe, expect, it } from "vitest";
import { isPlaylist, rewritePlaylist, segmentType, type PartKind } from "../../src/widgets/host/hls-playlist.js";

const seen: [string, PartKind][] = [];
const address = (url: string, kind: PartKind): string | undefined => {
  seen.push([url, kind]);
  return url.includes("blocked") ? undefined : `/m/${kind}/${String(seen.length)}`;
};

describe("HLS playlists", () => {
  it("keep a master playlist's variants and renditions, as Calomir's addresses", () => {
    seen.length = 0;
    const out = rewritePlaylist([
      "﻿#EXTM3U", "#EXT-X-VERSION:6", "# a comment", "#EXT-X-SESSION-DATA:DATA-ID=\"x\",URI=\"https://evil.example/\"",
      "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"a\",NAME=\"en\",URI=\"audio/en.m3u8\"",
      "#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID=\"s\",NAME=\"en\",URI=\"subs.m3u8\"",
      "#EXT-X-STREAM-INF:BANDWIDTH=800000,AUDIO=\"a\"", "low/index.m3u8",
      "#EXT-X-STREAM-INF:BANDWIDTH=9000000", "https://blocked.example/high.m3u8",
      "#EXT-X-I-FRAME-STREAM-INF:URI=\"iframes.m3u8\"",
    ].join("\r\n"), "https://cam.example/live/master.m3u8?token=abc", address);
    expect(out).toBe([
      "#EXTM3U", "#EXT-X-VERSION:6",
      "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"a\",NAME=\"en\",URI=\"/m/playlist/1\"",
      "#EXT-X-STREAM-INF:BANDWIDTH=800000,AUDIO=\"a\"", "/m/playlist/2", "",
    ].join("\n"));
    expect(seen).toEqual([["https://cam.example/live/audio/en.m3u8", "playlist"], ["https://cam.example/live/low/index.m3u8", "playlist"], ["https://blocked.example/high.m3u8", "playlist"]]);
  });

  it("keep a media playlist's segments, keys and init sections; drop the rest", () => {
    seen.length = 0;
    const out = rewritePlaylist([
      "#EXTM3U", "#EXT-X-TARGETDURATION:4", "#EXT-X-MAP:URI=\"init.mp4\"", "#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\",IV=0x1",
      "#EXT-X-KEY:METHOD=SAMPLE-AES,URI=\"skd://drm\"", "#EXT-X-PART:DURATION=0.5,URI=\"part0.m4s\"", "#EXTINF:4.0,",
      "#EXT-X-BYTERANGE:1000@0", "seg0.m4s", "#EXTINF:4.0,", "javascript:alert(1)", "#EXTINF:4.0,", "data:video/mp4;base64,AAAA", "#EXT-X-ENDLIST",
    ].join("\n"), "https://cam.example/v/index.m3u8", address);
    expect(out).toBe(["#EXTM3U", "#EXT-X-TARGETDURATION:4", "#EXT-X-MAP:URI=\"/m/init/1\"", "#EXT-X-KEY:METHOD=AES-128,URI=\"/m/key/2\",IV=0x1",
      "#EXTINF:4.0,", "#EXT-X-BYTERANGE:1000@0", "/m/segment/3", "#EXTINF:4.0,", "#EXTINF:4.0,", "#EXT-X-ENDLIST", ""].join("\n"));
    expect(seen.map(([url]) => url)).toEqual(["https://cam.example/v/init.mp4", "https://cam.example/v/key.bin", "https://cam.example/v/seg0.m4s"]);
  });

  it("are only what starts #EXTM3U", () => {
    expect(isPlaylist("﻿ #EXTM3U\n")).toBe(true);
    expect(isPlaylist("<html>#EXTM3U")).toBe(false);
  });

  it("have segments told apart by their bytes, never their names", () => {
    const ts = Buffer.alloc(376, 0);
    ts[0] = 0x47;
    ts[188] = 0x47;
    expect(segmentType(ts)).toBe("video/mp2t");
    const notTs = Buffer.from(ts);
    notTs[188] = 0;
    expect(segmentType(notTs)).toBeUndefined();
    expect(segmentType(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("styp"), Buffer.alloc(16)]))).toBe("video/mp4");
    expect(segmentType(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("moof"), Buffer.alloc(16)]))).toBe("video/mp4");
    expect(segmentType(Buffer.from([0xff, 0xf1, 0x50, 0x80]))).toBe("audio/aac");
    expect(segmentType(Buffer.from("ID3\u0004\u0000"))).toBe("audio/aac");
    expect(segmentType(Buffer.from("<!doctype html>"))).toBeUndefined();
  });
});
