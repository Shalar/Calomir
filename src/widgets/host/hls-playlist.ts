/**
 * Purpose: HLS for widgets: reading a service's playlists strictly and rewriting them so every address in them is one
 *          of Calomir's, and telling a segment's kind from its first bytes.
 * Responsibilities: Keep only tags a player needs to play (and drop the rest, comments included); resolve every URI
 *                   (a media line, EXT-X-KEY, EXT-X-MAP, EXT-X-MEDIA) against the playlist's own address and hand it
 *                   to `address` to turn into a Calomir address, dropping the line if it may not be reached; and say
 *                   what a segment is: MPEG-TS, fragmented MP4, AAC or ID3-tagged audio.
 * Public APIs: rewritePlaylist, PartKind, segmentType, isPlaylist, MAX_PLAYLIST_BYTES, MAX_SEGMENT_BYTES
 * Dependencies: none
 * Notes: Pure functions. Low-latency parts (EXT-X-PART, preload hints), I-frame playlists, subtitles, sample-level
 *        encryption and anything unknown are dropped: players fall back to whole segments. A URI that isn't http(s)
 *        (data:, javascript:) is never kept.
 */

export const MAX_PLAYLIST_BYTES = 1024 * 1024;
export const MAX_SEGMENT_BYTES = 50 * 1024 * 1024;

/** What an address in a playlist points at. */
export type PartKind = "playlist" | "segment" | "key" | "init";

/** Tags kept as they are: they carry no address. */
const PLAIN_TAGS = new Set([
  "EXTM3U", "EXT-X-VERSION", "EXT-X-TARGETDURATION", "EXT-X-MEDIA-SEQUENCE", "EXT-X-DISCONTINUITY-SEQUENCE",
  "EXT-X-PLAYLIST-TYPE", "EXT-X-ENDLIST", "EXT-X-INDEPENDENT-SEGMENTS", "EXT-X-START", "EXTINF", "EXT-X-BYTERANGE",
  "EXT-X-DISCONTINUITY", "EXT-X-PROGRAM-DATE-TIME", "EXT-X-GAP", "EXT-X-BITRATE",
]);

/** Whether a playlist's text is one: it starts with #EXTM3U. */
export function isPlaylist(text: string): boolean {
  return text.replace(/^\uFEFF/, "").trimStart().startsWith("#EXTM3U");
}

/** The tag's name, e.g. "EXT-X-KEY" from "#EXT-X-KEY:METHOD=…". */
function tagOf(line: string): string {
  const colon = line.indexOf(":");
  return (colon < 0 ? line : line.slice(0, colon)).slice(1);
}

/** An address in a playlist, resolved against the playlist's own, if it's http(s). */
function resolve(uri: string, base: string): string | undefined {
  try {
    const url = new URL(uri, base);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A playlist rewritten for a widget: known tags only, every address replaced by `address(url, kind)` (or the line
 * dropped when that answers undefined, or the address can't be used).
 */
export function rewritePlaylist(text: string, playlistUrl: string, address: (url: string, kind: PartKind) => string | undefined): string {
  const out: string[] = [];
  /** The kind of the next media line: a variant playlist after EXT-X-STREAM-INF, else a segment. */
  let next: PartKind = "segment";
  let pendingVariant: string | undefined;
  /** Rewrites a tag's URI="…" attribute; undefined (drop the tag) when it can't be. */
  const withUri = (line: string, kind: PartKind): string | undefined => {
    const match = /URI="([^"]*)"/.exec(line);
    if (match === null) {
      return line;
    }
    const url = resolve(match[1] ?? "", playlistUrl);
    const mapped = url === undefined ? undefined : address(url, kind);
    return mapped === undefined ? undefined : line.replace(match[0], `URI="${mapped}"`);
  };
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "") {
      continue;
    }
    if (!line.startsWith("#")) {
      const url = resolve(line, playlistUrl);
      const mapped = url === undefined ? undefined : address(url, next);
      if (mapped !== undefined) {
        if (pendingVariant !== undefined) {
          out.push(pendingVariant);
        }
        out.push(mapped);
      }
      next = "segment";
      pendingVariant = undefined;
      continue;
    }
    const tag = tagOf(line);
    if (!line.startsWith("#EXT")) {
      continue;
    }
    if (PLAIN_TAGS.has(tag)) {
      out.push(line);
    } else if (tag === "EXT-X-STREAM-INF") {
      // Its playlist is on the next line; the tag goes out only if that line does.
      pendingVariant = line;
      next = "playlist";
    } else if (tag === "EXT-X-KEY") {
      // Whole-segment AES-128 (and NONE) only: sample-level encryption is DRM's business.
      const method = /METHOD=([A-Z0-9-]+)/.exec(line)?.[1];
      const kept = method === "NONE" ? line : method === "AES-128" ? withUri(line, "key") : undefined;
      if (kept !== undefined) {
        out.push(kept);
      }
    } else if (tag === "EXT-X-MAP") {
      const kept = withUri(line, "init");
      if (kept !== undefined) {
        out.push(kept);
      }
    } else if (tag === "EXT-X-MEDIA") {
      // Other renditions (an audio track): its playlist, if it has one. Subtitles aren't media.
      if (!/TYPE=SUBTITLES|TYPE=CLOSED-CAPTIONS/.test(line)) {
        const kept = withUri(line, "playlist");
        if (kept !== undefined) {
          out.push(kept);
        }
      }
    }
  }
  return `${out.join("\n")}\n`;
}

/** The box type at a fragmented MP4's start ("ftyp", "moof"…). */
function boxType(bytes: Uint8Array, at: number): string {
  return bytes.length >= at + 8 ? String.fromCharCode(...bytes.subarray(at + 4, at + 8)) : "";
}

const MP4_BOXES = new Set(["ftyp", "styp", "moof", "sidx", "moov", "emsg", "prft", "free"]);

/** What a segment's first bytes say it is, as the Content-Type Calomir sends it with; undefined for anything else. */
export function segmentType(bytes: Uint8Array): string | undefined {
  if (bytes.length >= 1 && bytes[0] === 0x47 && (bytes.length < 189 || bytes[188] === 0x47)) {
    return "video/mp2t";
  }
  if (MP4_BOXES.has(boxType(bytes, 0))) {
    return "video/mp4";
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xf6) === 0xf0) {
    return "audio/aac";
  }
  if (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    // Packed audio: an ID3 tag (the timestamp) before AAC frames.
    return "audio/aac";
  }
  return undefined;
}
