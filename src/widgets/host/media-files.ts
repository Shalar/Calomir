/**
 * Purpose: Media files for widgets' <video> and <audio> elements (a recording, a clip, a song, a media server's direct
 *          or transcoded stream), relayed by Calomir with seeking.
 * Responsibilities: Tell a video (MP4, WebM) or an audio file (MP3, AAC, M4A, FLAC, Ogg, WAV, WebM audio) from
 *                   anything else by its first bytes; forward one byte range of the request to the service; answer with
 *                   the service's range and length but Calomir's own Content-Type, and only for a file whose start was
 *                   checked; and pass the bytes on within the relay budget, stopping when the viewer leaves.
 * Public APIs: fileType, FileKind, rangeOf, relayFile, FileTypes
 * Dependencies: express types, ./media-sessions.service
 * Notes: A file's middle can't be checked, so a file is let through only once its first bytes are a container of its
 *        kind, always with Calomir's type for it, nosniff and a sandboxing CSP: a browser can only play it. The type is
 *        remembered per file (session key), so a seek into the middle doesn't have to read the start again.
 */
import type { Request, Response } from "express";
import type { MediaSession, MediaSessionsService } from "./media-sessions.service.js";

/** What a media action's files are. */
export type FileKind = "video" | "audio";

const CONNECT_TIMEOUT_MS = 10_000;
/** How long a file's checked type is remembered. */
const TYPE_MS = 60 * 60_000;
/** How often a long answer checks that its viewer still may watch. */
const RECHECK_MS = 60_000;

const ascii = (bytes: Uint8Array, at: number, text: string): boolean => bytes.length >= at + text.length && Array.from(text).every((character, index) => bytes[at + index] === character.charCodeAt(0));

/**
 * What a file's first bytes say it is, as the Content-Type Calomir sends it with, for a file of `kind`; undefined
 * for anything else. ISO base media ("ftyp" at 4) is video/mp4 or audio/mp4 and an EBML header video/webm or
 * audio/webm, as the kind says; the rest are audio only.
 */
export function fileType(bytes: Uint8Array, kind: FileKind): string | undefined {
  if (ascii(bytes, 4, "ftyp")) {
    return kind === "video" ? "video/mp4" : "audio/mp4";
  }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return kind === "video" ? "video/webm" : "audio/webm";
  }
  if (kind === "video") {
    return undefined;
  }
  const second = bytes[1] ?? 0;
  if (ascii(bytes, 0, "fLaC")) {
    return "audio/flac";
  }
  if (ascii(bytes, 0, "OggS")) {
    return "audio/ogg";
  }
  if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WAVE")) {
    return "audio/wav";
  }
  if (bytes[0] === 0xff && (second & 0xf6) === 0xf0) {
    return "audio/aac";
  }
  // MP3: an ID3v2 tag first, or an MPEG audio frame (sync bits, and a layer, unlike AAC's ADTS).
  if (ascii(bytes, 0, "ID3") || (bytes[0] === 0xff && (second & 0xe0) === 0xe0 && (second & 0x06) !== 0)) {
    return "audio/mpeg";
  }
  return undefined;
}

/** A request's byte range, if it asks for one: a single "bytes=a-b", "bytes=a-" or "bytes=-n"; anything else is none. */
export function rangeOf(header: string | undefined): string | undefined {
  const match = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(header?.trim() ?? "");
  return match === null || (match[1] === "" && match[2] === "") ? undefined : `bytes=${match[1] ?? ""}-${match[2] ?? ""}`;
}

/** The checked types of files, by session key, for a while. */
export class FileTypes {
  private readonly known = new Map<string, { readonly type: string; readonly until: number }>();

  public get(key: string): string | undefined {
    const found = this.known.get(key);
    if (found !== undefined && found.until <= Date.now()) {
      this.known.delete(key);
      return undefined;
    }
    return found?.type;
  }

  public set(key: string, type: string): void {
    if (this.known.size > 10_000) {
      this.known.clear();
    }
    this.known.set(key, { type, until: Date.now() + TYPE_MS });
  }
}

async function fetchUpstream(sessions: MediaSessionsService, session: MediaSession, range: string | undefined, signal: AbortSignal): Promise<globalThis.Response> {
  const upstream = await sessions.upstream(session);
  const connecting = new AbortController();
  const timeout = setTimeout(() => { connecting.abort(); }, CONNECT_TIMEOUT_MS);
  try {
    return await fetch(upstream.url, {
      headers: { ...upstream.headers, Accept: "video/*, audio/*, */*;q=0.1", ...(range === undefined ? {} : { Range: range }) },
      redirect: "error", signal: AbortSignal.any([signal, connecting.signal]),
    });
  } finally {
    clearTimeout(timeout);
  }
}

/** The file's type, checked from its first bytes (asking for them when the request starts elsewhere). */
async function checkedType(sessions: MediaSessionsService, session: MediaSession, kind: FileKind, types: FileTypes, signal: AbortSignal): Promise<string | undefined> {
  const known = types.get(session.key);
  if (known !== undefined) {
    return known;
  }
  const head = await fetchUpstream(sessions, session, "bytes=0-63", signal);
  const bytes = new Uint8Array((await head.arrayBuffer()).slice(0, 64));
  const type = head.ok ? fileType(bytes, kind) : undefined;
  if (type !== undefined) {
    types.set(session.key, type);
  }
  return type;
}

/**
 * Answers a <video>'s or <audio>'s request for an (opened, admitted) session: the asked-for range of the file, if its
 * start is a container of `kind`. `done` runs once the answer ends, however it ends.
 */
export async function relayFile(sessions: MediaSessionsService, session: MediaSession, kind: FileKind, types: FileTypes, request: Request, response: Response, done: () => void): Promise<void> {
  const aborter = new AbortController();
  const state = { finished: false };
  const recheck = setInterval(() => {
    void session.stillAllowed().then((allowed) => { if (!allowed) { response.destroy(); finish(); } }, () => { response.destroy(); finish(); });
  }, RECHECK_MS);
  const finish = (): void => {
    if (!state.finished) {
      state.finished = true;
      clearInterval(recheck);
      aborter.abort();
      done();
    }
  };
  request.on("close", finish);
  try {
    const type = await checkedType(sessions, session, kind, types, aborter.signal);
    if (type === undefined) {
      response.status(502).json({ error: { code: "service_error", message: kind === "video" ? "The service didn't answer with an MP4 or WebM video." : "The service didn't answer with an audio file Calomir knows (MP3, AAC, M4A, FLAC, Ogg, WAV or WebM)." } });
      return;
    }
    const answer = await fetchUpstream(sessions, session, rangeOf(request.headers.range), aborter.signal);
    if (answer.status !== 200 && answer.status !== 206 && answer.status !== 416) {
      response.status(502).json({ error: { code: "service_error", message: `The service answered ${String(answer.status)}.` } });
      return;
    }
    response.status(answer.status);
    response.setHeader("Content-Type", type);
    response.setHeader("Accept-Ranges", "bytes");
    for (const name of ["content-range", "content-length"]) {
      const value = answer.headers.get(name);
      if (value !== null && /^[\x20-\x7E]{1,200}$/.test(value)) {
        response.setHeader(name, value);
      }
    }
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
    response.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    if (answer.body === null || answer.status === 416) {
      response.end();
      return;
    }
    for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) {
      await sessions.wait(chunk.length);
      if (!response.write(chunk)) {
        await new Promise<void>((resolve) => { response.once("drain", resolve); response.once("close", resolve); });
      }
      // Read through the object: the viewer can leave (or lose access) while a chunk is on its way.
      if (state.finished) {
        return;
      }
    }
    response.end();
  } catch {
    if (!response.headersSent) {
      response.status(502).json({ error: { code: "service_error", message: "The service couldn't be reached." } });
    } else {
      response.destroy();
    }
  } finally {
    finish();
  }
}
