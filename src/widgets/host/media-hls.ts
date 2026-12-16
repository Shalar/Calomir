/**
 * Purpose: HLS streams for widgets (a traffic camera's, an NVR's, a media server's): playlists rewritten so every
 *          address in them is Calomir's, and their parts relayed only when their bytes are what a playlist may hold.
 * Responsibilities: Answer a session's playlist, or one of its parts (a variant playlist, a segment, an init section,
 *                   an AES-128 key) by its part address: fetch it where the secret may go, check it (a playlist
 *                   starts #EXTM3U and is rewritten; a segment or init section is MPEG-TS, fragmented MP4 or AAC by its
 *                   first bytes, at most MAX_SEGMENT_BYTES; a key is 16 bytes), and send it on with Calomir's own
 *                   Content-Type, within the relay budget. Byte ranges (EXT-X-BYTERANGE) are forwarded.
 * Public APIs: relayHls, mediaHeaders
 * Dependencies: express types, ./hls-playlist, ./media-sessions.service, ./media-video (rangeOf)
 * Notes: Answers carry Access-Control-Allow-Origin "*" (never credentials), since a player in the widget's opaque
 *        origin fetches them; the address is the permission. Nothing passes unchecked: a playlist is text Calomir
 *        wrote, and a segment's first bytes decide its type.
 */
import type { Request, Response } from "express";
import { isPlaylist, MAX_PLAYLIST_BYTES, MAX_SEGMENT_BYTES, rewritePlaylist, segmentType, type PartKind } from "./hls-playlist.js";
import type { MediaSession, MediaSessionsService } from "./media-sessions.service.js";
import { rangeOf } from "./media-video.js";

const CONNECT_TIMEOUT_MS = 10_000;
/** Bytes read before a segment's kind is decided (an MPEG-TS packet and the next sync byte). */
const SNIFF_BYTES = 189;

/** The headers every media answer carries: Calomir's type, no sniffing, sandboxed, readable by the widget's player. */
export function mediaHeaders(response: Response, type: string): void {
  response.setHeader("Content-Type", type);
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
  response.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
}

async function get(url: string, headers: Readonly<Record<string, string>>, range: string | undefined, signal: AbortSignal): Promise<globalThis.Response> {
  const connecting = new AbortController();
  const timeout = setTimeout(() => { connecting.abort(); }, CONNECT_TIMEOUT_MS);
  try {
    return await fetch(url, { headers: { ...headers, ...(range === undefined ? {} : { Range: range }) }, redirect: "error", signal: AbortSignal.any([signal, connecting.signal]) });
  } finally {
    clearTimeout(timeout);
  }
}

/** Reads up to `max` bytes of an answer (refusing more), for playlists and keys. */
async function readAll(answer: globalThis.Response, max: number): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of (answer.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > max) {
      return undefined;
    }
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function refuse(response: Response, message: string): void {
  if (!response.headersSent) {
    response.status(502).json({ error: { code: "service_error", message } });
  }
}

/**
 * Answers an (opened) HLS session's request: its playlist when `part` is undefined, else the part it names (checked
 * against the session's `address` by media-sessions.service).
 */
export async function relayHls(sessions: MediaSessionsService, session: MediaSession, address: string, part: string | undefined, request: Request, response: Response): Promise<void> {
  const aborter = new AbortController();
  request.on("close", () => { aborter.abort(); });
  const named: { readonly kind: PartKind; readonly url: string } | undefined = part === undefined ? undefined : sessions.partOf(address, part);
  const kind: PartKind = named?.kind ?? "playlist";
  try {
    const upstream = named === undefined ? await sessions.upstream(session) : await sessions.partUpstream(session, named.url);
    const answer = await get(upstream.url, upstream.headers, kind === "segment" || kind === "init" ? rangeOf(request.headers.range) : undefined, aborter.signal);
    if (!answer.ok) {
      refuse(response, `The service answered ${String(answer.status)}.`);
      return;
    }
    if (kind === "playlist") {
      const bytes = await readAll(answer, MAX_PLAYLIST_BYTES);
      const text = bytes?.toString("utf8") ?? "";
      if (!isPlaylist(text)) {
        refuse(response, "The service didn't answer with an HLS playlist.");
        return;
      }
      // Addresses in a playlist are relative to the playlist (never to a credential in its query).
      const base = named?.url ?? upstream.url;
      const rewritten = rewritePlaylist(text, base, (url, partKind) => sessions.partAddress(address, partKind, url));
      await sessions.wait(rewritten.length);
      mediaHeaders(response, "application/vnd.apple.mpegurl");
      response.status(200).end(rewritten);
      return;
    }
    if (kind === "key") {
      const key = await readAll(answer, 64);
      if (key?.length !== 16) {
        refuse(response, "The service didn't answer with an AES-128 key.");
        return;
      }
      mediaHeaders(response, "application/octet-stream");
      response.status(200).end(key);
      return;
    }
    // A segment or init section: decided by its first bytes, then passed on as it comes.
    const reader = (answer.body as unknown as AsyncIterable<Uint8Array> | null) ?? [];
    let head = Buffer.alloc(0);
    let type: string | undefined;
    let sent = 0;
    for await (const chunk of reader) {
      if (type === undefined) {
        head = Buffer.concat([head, chunk]);
        if (head.length < SNIFF_BYTES) {
          continue;
        }
        type = segmentType(head);
        if (type === undefined) {
          refuse(response, "The service didn't answer with a media segment.");
          return;
        }
        mediaHeaders(response, type);
        response.status(answer.status);
        const range = answer.headers.get("content-range");
        if (range !== null && /^[\x20-\x7E]{1,200}$/.test(range)) {
          response.setHeader("Content-Range", range);
        }
        response.setHeader("Accept-Ranges", "bytes");
        await send(head);
        continue;
      }
      await send(Buffer.from(chunk));
    }
    if (type === undefined) {
      // Shorter than the sniffing window: decide on what there is.
      type = segmentType(head);
      if (type === undefined) {
        refuse(response, "The service didn't answer with a media segment.");
        return;
      }
      mediaHeaders(response, type);
      response.status(answer.status);
      await send(head);
    }
    response.end();

    async function send(bytes: Buffer): Promise<void> {
      sent += bytes.length;
      if (sent > MAX_SEGMENT_BYTES) {
        throw new Error("segment too large");
      }
      await sessions.wait(bytes.length);
      if (!response.write(bytes)) {
        await new Promise<void>((resolve) => { response.once("drain", resolve); response.once("close", resolve); });
      }
    }
  } catch {
    if (response.headersSent) {
      response.destroy();
    } else {
      refuse(response, "The service couldn't be reached, or answered with something that can't be passed on.");
    }
  }
}
