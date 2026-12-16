/**
 * Purpose: Cameras for widgets (a printer's webcam, a public traffic camera): one connection per camera, shared by
 *          everyone watching it, passed on as checked frames.
 * Responsibilities: Open a camera with the session's upstream request (its entry's secret); read an MJPEG stream frame
 *                   by frame, or poll a camera that only gives single images; keep only JPEG and PNG frames; give each
 *                   watcher the latest frame at once, then the new ones, at most its action's frames a second; check
 *                   every minute that each watcher still may watch; and close a camera a few seconds after its last
 *                   watcher leaves.
 * Public APIs: MediaStreamsService
 * Dependencies: @nestjs/common, ./media-frames, ./media-sessions.service
 * Notes: Who may watch is media-sessions.service's to say; nothing the camera sends reaches a browser unless it's an
 *        image by its bytes.
 */
import { Inject, Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { boundaryOf, FrameReader, frameType, MAX_FRAME_BYTES } from "./media-frames.js";
import { MediaSessionsService, type MediaSession } from "./media-sessions.service.js";

/** How long a camera stays open after its last watcher leaves. */
const IDLE_MS = 5000;
const CONNECT_TIMEOUT_MS = 10_000;
const RETRY_MS = 5000;
/** How often a watch checks that its viewer still may watch. */
const RECHECK_MS = 60_000;

interface Camera {
  readonly watchers: Set<(frame: Uint8Array) => void>;
  latest: Uint8Array | undefined;
  stop: () => void;
  idle: ReturnType<typeof setTimeout> | undefined;
}

@Injectable()
export class MediaStreamsService implements OnModuleDestroy {
  private readonly logger = new Logger(MediaStreamsService.name);
  private readonly cameras = new Map<string, Camera>();

  public constructor(@Inject(MediaSessionsService) private readonly sessions: MediaSessionsService) {}

  /**
   * Starts a watch of an (opened, allowed) session's camera: `send` gets each frame, the latest one first, until
   * `stop()` or the viewer may no longer watch; `ended` once it's over.
   */
  public watch(session: MediaSession, send: (frame: Uint8Array) => void, ended: () => void): { stop(): void } {
    const current = this.cameras.get(session.key) ?? this.open(session);
    clearTimeout(current.idle);
    current.idle = undefined;
    // Each watcher gets at most its action's frames a second. An allowance (refilled as time passes, holding up to
    // two frames) rather than a strict gap, so a frame arriving a little early, as camera frames do, isn't dropped.
    const gap = 1000 / (session.action.maxFps ?? 10);
    let allowance = 1;
    let last = Date.now();
    const watcher = (frame: Uint8Array): void => {
      const now = Date.now();
      allowance = Math.min(2, allowance + (now - last) / gap);
      last = now;
      // Over the relay budget, a camera skips frames rather than falling behind.
      if (allowance >= 1 && this.sessions.spend(frame.length)) {
        allowance -= 1;
        send(frame);
      }
    };
    current.watchers.add(watcher);
    if (current.latest !== undefined) {
      send(current.latest);
    }
    let done = false;
    const stop = (): void => {
      if (done) {
        return;
      }
      done = true;
      clearInterval(recheck);
      current.watchers.delete(watcher);
      if (current.watchers.size === 0) {
        current.idle = setTimeout(() => { current.stop(); this.cameras.delete(session.key); }, IDLE_MS);
      }
      ended();
    };
    const recheck = setInterval(() => {
      void session.stillAllowed().then((allowed) => { if (!allowed) { stop(); } }, () => { stop(); });
    }, RECHECK_MS);
    return { stop };
  }

  public onModuleDestroy(): void {
    for (const camera of this.cameras.values()) {
      clearTimeout(camera.idle);
      camera.stop();
    }
    this.cameras.clear();
  }

  /** Opens a camera and keeps it open (reconnecting) until stopped; frames go to its watchers. */
  private open(session: MediaSession): Camera {
    const { action, entry } = session;
    // A camera giving single images is asked for as often as the action that opened it allows (twice a second at most).
    const gap = 1000 / (action.maxFps ?? 10);
    const camera: Camera = { watchers: new Set(), latest: undefined, stop: () => undefined, idle: undefined };
    this.cameras.set(session.key, camera);
    const aborter = new AbortController();
    const state: { stopped: boolean; retry?: ReturnType<typeof setTimeout> } = { stopped: false };
    camera.stop = (): void => { state.stopped = true; clearTimeout(state.retry); aborter.abort(); };
    const frame = (image: Uint8Array): void => {
      camera.latest = image;
      camera.watchers.forEach((watcher) => { watcher(image); });
    };
    // Read through a function: the camera can be stopped while a read is under way.
    const stopped = (): boolean => state.stopped;
    const run = async (): Promise<void> => {
      while (!stopped()) {
        try {
          const request = await this.sessions.upstream(session);
          // A camera giving single images is asked again at once (read() waited the frame gap).
          if (await this.read(request, aborter.signal, gap, frame) === "again") {
            continue;
          }
        } catch (error: unknown) {
          if (!stopped()) {
            this.logger.warn(`Camera "${action.name}" of ${entry.name}: ${error instanceof Error ? error.message : "it failed"}; trying again.`);
          }
        }
        if (!stopped()) {
          await new Promise<void>((resolve) => { state.retry = setTimeout(resolve, RETRY_MS); });
        }
      }
    };
    void run();
    return camera;
  }

  /**
   * Reads the camera until it ends or `signal` aborts: an MJPEG stream frame by frame, or (a camera that answers with
   * one image) that image, then the next after `gap`, and so on.
   */
  private async read(request: { readonly url: string; readonly headers: Readonly<Record<string, string>> }, signal: AbortSignal, gap: number, frame: (image: Uint8Array) => void): Promise<"again" | "ended"> {
    // The timeout covers only the camera's first answer: a stream then runs for as long as it's watched.
    const connecting = new AbortController();
    const timeout = setTimeout(() => { connecting.abort(); }, CONNECT_TIMEOUT_MS);
    const response = await fetch(request.url, { headers: { ...request.headers, Accept: "multipart/x-mixed-replace, image/jpeg, image/png" }, redirect: "error", signal: AbortSignal.any([signal, connecting.signal]) })
      .finally(() => { clearTimeout(timeout); });
    if (!response.ok || response.body === null) {
      throw new Error(`it answered ${String(response.status)}`);
    }
    const boundary = boundaryOf(response.headers.get("content-type"));
    if (boundary === undefined) {
      // A single image: keep it if it is one, then ask again after the gap (at most twice a second).
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > MAX_FRAME_BYTES || frameType(bytes) === undefined) {
        throw new Error("it didn't answer with a JPEG or PNG image, or an MJPEG stream");
      }
      frame(bytes);
      await new Promise<void>((resolve) => { setTimeout(resolve, Math.max(gap, 500)); });
      return "again";
    }
    const reader = new FrameReader(boundary);
    const stream = response.body as unknown as AsyncIterable<Uint8Array>;
    for await (const chunk of stream) {
      reader.push(chunk).forEach(frame);
      if (reader.broken) {
        throw new Error("its stream isn't one Calomir can read");
      }
    }
    return "ended";
  }
}
