/**
 * Purpose: Serves cameras, videos and music to widgets' <img>, <video> and <audio> elements.
 * Responsibilities: GET /api/widget-media/:token: what a widget was given an address for: a camera as an MJPEG stream
 *                   of checked frames (multipart/x-mixed-replace), until the viewer leaves or may no longer watch; or
 *                   a video or audio file, a range at a time (media-files.ts); an HLS playlist or one of its parts
 *                   (media-hls.ts); or a live fragmented MP4 stream (media-live.ts).
 * Public APIs: WidgetMediaController
 * Dependencies: @nestjs/common, express, ./media-sessions.service, ./media-streams.service, ./media-frames,
 *               ./media-files, ./media-hls, ./media-live
 * Notes: The widget's sandboxed frame can't send the viewer's cookies, so the address itself is the permission
 *        (media-sessions.service.ts). The answer can only be images: nosniff, a sandboxing CSP, and readable from the
 *        widget's opaque origin (Cross-Origin-Resource-Policy: cross-origin). A slow viewer skips frames rather than
 *        queueing them. Every request opens the address afresh, checking its viewer still may watch.
 */
import { Controller, Get, HttpCode, Inject, Options, Param, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { CurrentRequest } from "../../permissions/current-request.js";
import { Public } from "../../permissions/route-access.js";
import { framePart, MEDIA_BOUNDARY } from "./media-frames.js";
import { MediaSessionsService } from "./media-sessions.service.js";
import { MediaStreamsService } from "./media-streams.service.js";
import { relayFile, FileTypes } from "./media-files.js";
import { relayHls } from "./media-hls.js";
import { relayLive } from "./media-live.js";

@Controller("api/widget-media")
@Public()
export class WidgetMediaController {
  /** The checked types of video files, so a seek needn't read a file's start again. */
  private readonly fileTypes = new FileTypes();

  public constructor(
    @Inject(MediaSessionsService) private readonly sessions: MediaSessionsService,
    @Inject(MediaStreamsService) private readonly cameras: MediaStreamsService,
  ) {}

  @Get(":token")
  public async watch(@Param("token") token: string, @CurrentRequest() request: Request, @Res() response: Response): Promise<void> {
    let started = false;
    let waiting = false;
    const send = (frame: Uint8Array): void => {
      if (!started) {
        started = true;
        response.status(200);
        response.setHeader("Content-Type", `multipart/x-mixed-replace; boundary=${MEDIA_BOUNDARY}`);
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
        response.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        // Tells nginx-style reverse proxies not to buffer the stream, so frames arrive as they come.
        response.setHeader("X-Accel-Buffering", "no");
      }
      if (waiting) {
        return;
      }
      if (!response.write(framePart(frame))) {
        waiting = true;
        response.once("drain", () => { waiting = false; });
      }
    };
    const session = await this.sessions.open(token);
    if (session.action.media === "hls") {
      this.sessions.touch(session, request.ip);
      await relayHls(this.sessions, session, token, undefined, request, response);
      return;
    }
    const release = this.sessions.admit(session, request.ip);
    if (session.action.media === "video" || session.action.media === "audio") {
      await relayFile(this.sessions, session, session.action.media, this.fileTypes, request, response, release);
      return;
    }
    if (session.action.media === "live") {
      await relayLive(this.sessions, session, request, response, release);
      return;
    }
    const watch = this.cameras.watch(session, send, () => {
      release();
      if (!started) {
        response.status(204);
      }
      response.end();
    });
    request.on("close", () => { watch.stop(); });
  }

  /** A part of an HLS stream (a variant playlist, a segment, a key), named by its address under the session's. */
  @Get(":token/:part")
  public async part(@Param("token") token: string, @Param("part") part: string, @CurrentRequest() request: Request, @Res() response: Response): Promise<void> {
    const session = await this.sessions.open(token);
    if (session.action.media !== "hls") {
      response.status(404).end();
      return;
    }
    this.sessions.touch(session, request.ip);
    await relayHls(this.sessions, session, token, part, request, response);
  }

  /** A player's preflight for a ranged request from the widget's opaque origin: allowed, with no credentials. */
  @Options([":token", ":token/:part"])
  @HttpCode(204)
  public preflight(@Res({ passthrough: true }) response: Response): void {
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Access-Control-Allow-Methods", "GET");
    response.setHeader("Access-Control-Allow-Headers", "Range");
    response.setHeader("Access-Control-Max-Age", "600");
  }
}
