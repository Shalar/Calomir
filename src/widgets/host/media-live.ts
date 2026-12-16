/**
 * Purpose: Low-latency live video for widgets: a fragmented MP4 stream (go2rtc's or Frigate's /api/stream.mp4, say)
 *          relayed as it comes, its box structure checked in flight.
 * Responsibilities: Read an MP4 stream's box headers as bytes pass (sizes, 64-bit sizes, types), allowing only the
 *                   boxes a fragmented MP4 is made of, each within a sane size, starting with ftyp; and relay a
 *                   session's stream to one viewer within the relay budget, ending it at the first box that breaks
 *                   the rules, when the viewer leaves, or when they may no longer watch.
 * Public APIs: BoxReader, relayLive, BOX_LIMITS
 * Dependencies: express types, ./media-hls (mediaHeaders), ./media-sessions.service
 * Notes: Box contents (the media data) pass unread; the structure around them can't be anything but MP4 boxes. Each
 *        viewer has their own upstream stream: a late joiner of a shared one would need to start at a keyframe, and
 *        go2rtc serves each viewer cheaply.
 */
import type { Request, Response } from "express";
import { mediaHeaders } from "./media-hls.js";
import type { MediaSession, MediaSessionsService } from "./media-sessions.service.js";

/** The boxes a fragmented MP4 stream may hold, and how big each may be. */
export const BOX_LIMITS: Readonly<Record<string, number>> = {
  ftyp: 64 * 1024, styp: 64 * 1024, moov: 1024 * 1024, moof: 1024 * 1024, mdat: 16 * 1024 * 1024,
  sidx: 64 * 1024, free: 64 * 1024, skip: 64 * 1024, emsg: 64 * 1024, prft: 64 * 1024,
};

const CONNECT_TIMEOUT_MS = 10_000;
const RECHECK_MS = 60_000;

/** Checks an MP4 stream's boxes as its bytes arrive; push() throws at the first box that breaks the rules. */
export class BoxReader {
  /** Bytes of the current box's header read so far. */
  private header = Buffer.alloc(0);
  /** Bytes left of the current box's body (after its header). */
  private left = 0;
  private first = true;

  public push(chunk: Uint8Array): void {
    let at = 0;
    while (at < chunk.length) {
      if (this.left > 0) {
        const step = Math.min(this.left, chunk.length - at);
        this.left -= step;
        at += step;
        continue;
      }
      // A header: 8 bytes, or 16 when its size is 64-bit (size 1).
      const need = this.header.length >= 4 && this.header.readUInt32BE(0) === 1 ? 16 : 8;
      const step = Math.min(need - this.header.length, chunk.length - at);
      this.header = Buffer.concat([this.header, chunk.subarray(at, at + step)]);
      at += step;
      if (this.header.length === 8 && this.header.readUInt32BE(0) === 1) {
        continue;
      }
      if (this.header.length === need) {
        this.left = this.box(need);
        this.header = Buffer.alloc(0);
      }
    }
  }

  /** Checks a complete header; answers the size of the box's body. */
  private box(headerSize: number): number {
    const type = this.header.toString("latin1", 4, 8);
    const size = headerSize === 16 ? Number(this.header.readBigUInt64BE(8)) : this.header.readUInt32BE(0);
    const limit = BOX_LIMITS[type];
    if (this.first && type !== "ftyp") {
      throw new Error("the stream doesn't start as an MP4");
    }
    this.first = false;
    // Size 0 ("to the end of the file") has no end in a live stream: refused like anything unknown or too big.
    if (limit === undefined || size < headerSize || size - headerSize > limit) {
      throw new Error(`the stream holds a box Calomir doesn't pass on (${JSON.stringify(type)}, ${String(size)} bytes)`);
    }
    return size - headerSize;
  }
}

/** Relays an (opened, admitted) session's live stream to one viewer; `done` runs once it ends, however it ends. */
export async function relayLive(sessions: MediaSessionsService, session: MediaSession, request: Request, response: Response, done: () => void): Promise<void> {
  const aborter = new AbortController();
  const state = { finished: false };
  const recheck = setInterval(() => {
    void session.stillAllowed().then((allowed) => { if (!allowed) { finish(); } }, () => { finish(); });
  }, RECHECK_MS);
  const finish = (): void => {
    if (!state.finished) {
      state.finished = true;
      clearInterval(recheck);
      aborter.abort();
      if (response.headersSent) {
        response.end();
      }
      done();
    }
  };
  request.on("close", finish);
  try {
    const upstream = await sessions.upstream(session);
    const connecting = new AbortController();
    const timeout = setTimeout(() => { connecting.abort(); }, CONNECT_TIMEOUT_MS);
    const answer = await fetch(upstream.url, { headers: { ...upstream.headers, Accept: "video/mp4" }, redirect: "error", signal: AbortSignal.any([aborter.signal, connecting.signal]) })
      .finally(() => { clearTimeout(timeout); });
    if (!answer.ok || answer.body === null) {
      response.status(502).json({ error: { code: "service_error", message: `The service answered ${String(answer.status)}.` } });
      return;
    }
    const boxes = new BoxReader();
    for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) {
      boxes.push(chunk);
      if (!response.headersSent) {
        mediaHeaders(response, "video/mp4");
        response.status(200);
      }
      await sessions.wait(chunk.length);
      if (!response.write(chunk)) {
        await new Promise<void>((resolve) => { response.once("drain", resolve); response.once("close", resolve); });
      }
      // Read through the object: the viewer can leave (or lose access) while a chunk is on its way.
      if (state.finished) {
        return;
      }
    }
  } catch {
    if (!response.headersSent) {
      response.status(502).json({ error: { code: "service_error", message: "The service couldn't be reached, or sent something that isn't a fragmented MP4 stream." } });
    } else {
      response.destroy();
    }
  } finally {
    finish();
  }
}
