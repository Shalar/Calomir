/**
 * Purpose: Video files for widgets' <video> elements (a recording, a clip, a media server's direct stream), relayed by
 *          Calomir with seeking.
 * Responsibilities: Tell an MP4 from a WebM by its first bytes (and anything else from both); forward one byte range
 *                   of the request to the service; answer with the service's range and length but Calomir's own
 *                   Content-Type, and only for a file whose start was checked; and pass the bytes on within the relay
 *                   budget, stopping when the viewer leaves.
 * Public APIs: videoType, rangeOf, relayVideo, VideoTypes
 * Dependencies: express types, ./media-sessions.service
 * Notes: A video's middle can't be checked, so a file is let through only once its first bytes are a video container,
 *        always as video/mp4 or video/webm with nosniff and a sandboxing CSP: a browser can only play it. The type is
 *        remembered per file (session key), so a seek into the middle doesn't have to read the start again.
 */
import type { Request, Response } from "express";
import type { MediaSession, MediaSessionsService } from "./media-sessions.service.js";

export type VideoType = "video/mp4" | "video/webm";

const CONNECT_TIMEOUT_MS = 10_000;
/** How long a file's checked type is remembered. */
const TYPE_MS = 60 * 60_000;
/** How often a long answer checks that its viewer still may watch. */
const RECHECK_MS = 60_000;

/** What a video file's first bytes say it is: MP4 (ISO base media, "ftyp" at 4), WebM (an EBML header), or neither. */
export function videoType(bytes: Uint8Array): VideoType | undefined {
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    return "video/mp4";
  }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return "video/webm";
  }
  return undefined;
}

/** A request's byte range, if it asks for one: a single "bytes=a-b", "bytes=a-" or "bytes=-n"; anything else is none. */
export function rangeOf(header: string | undefined): string | undefined {
  const match = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(header?.trim() ?? "");
  return match === null || (match[1] === "" && match[2] === "") ? undefined : `bytes=${match[1] ?? ""}-${match[2] ?? ""}`;
}

/** The checked types of files, by session key, for a while. */
export class VideoTypes {
  private readonly known = new Map<string, { readonly type: VideoType; readonly until: number }>();

  public get(key: string): VideoType | undefined {
    const found = this.known.get(key);
    if (found !== undefined && found.until <= Date.now()) {
      this.known.delete(key);
      return undefined;
    }
    return found?.type;
  }

  public set(key: string, type: VideoType): void {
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
      headers: { ...upstream.headers, Accept: "video/mp4, video/webm, */*;q=0.1", ...(range === undefined ? {} : { Range: range }) },
      redirect: "error", signal: AbortSignal.any([signal, connecting.signal]),
    });
  } finally {
    clearTimeout(timeout);
  }
}

/** The file's type, checked from its first bytes (asking for them when the request starts elsewhere). */
async function checkedType(sessions: MediaSessionsService, session: MediaSession, types: VideoTypes, signal: AbortSignal): Promise<VideoType | undefined> {
  const known = types.get(session.key);
  if (known !== undefined) {
    return known;
  }
  const head = await fetchUpstream(sessions, session, "bytes=0-63", signal);
  const bytes = new Uint8Array((await head.arrayBuffer()).slice(0, 64));
  const type = head.ok ? videoType(bytes) : undefined;
  if (type !== undefined) {
    types.set(session.key, type);
  }
  return type;
}

/**
 * Answers a <video>'s request for an (opened, admitted) session: the asked-for range of the file, if its start is a
 * video container. `done` runs once the answer ends, however it ends.
 */
export async function relayVideo(sessions: MediaSessionsService, session: MediaSession, types: VideoTypes, request: Request, response: Response, done: () => void): Promise<void> {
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
    const type = await checkedType(sessions, session, types, aborter.signal);
    if (type === undefined) {
      response.status(502).json({ error: { code: "service_error", message: "The service didn't answer with an MP4 or WebM video." } });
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
