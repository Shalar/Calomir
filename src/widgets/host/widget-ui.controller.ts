/**
 * Purpose: Serves widget packages' UI files to their sandboxed iframes.
 * Responsibilities: GET /api/widget-ui/:package/:version/*path with a strict, sandboxing Content-Security-Policy.
 * Public APIs: WidgetUiController, WIDGET_UI_CSP
 * Dependencies: @nestjs/common, express, ./widget-packages.service
 * Notes: The CSP's "sandbox allow-scripts" keeps the files in an opaque origin even if someone opens one directly in
 *        a tab, so widget code never runs as Calomir (no cookies, no API access). No network access (connect-src
 *        'none', and webrtc 'block' where browsers enforce it): widgets get data only through the host page, and
 *        media only through <img>, <video> and <audio> elements loading Calomir's media addresses, whose bytes widget
 *        code can't read. CORS is
 *        open because module scripts loaded from an opaque origin need it, and these files are only package code.
 */
import { Controller, Get, Inject, Param, Res } from "@nestjs/common";
import type { Response } from "express";
import { NotFoundError } from "../../errors/app-errors.js";
import { Public } from "../../permissions/route-access.js";
import { WidgetPackagesService } from "./widget-packages.service.js";

export const WIDGET_UI_CSP = [
  "sandbox allow-scripts",
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  // Cameras and videos come from Calomir's own media addresses (MSE players use blob: URLs).
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'none'",
  // WebRTC isn't covered by connect-src: a widget could otherwise open a peer connection to a server of its own.
  // Browsers that don't know this directive ignore it (see docs/widgets.md, "What this doesn't stop").
  "webrtc 'block'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join("; ");

@Controller("api/widget-ui")
@Public()
export class WidgetUiController {
  public constructor(@Inject(WidgetPackagesService) private readonly packages: WidgetPackagesService) {}

  @Get(":package/:version/*path")
  public async file(@Param("package") packageId: string, @Param("version") version: string, @Param("path") path: string | string[], @Res() response: Response): Promise<void> {
    const relative = Array.isArray(path) ? path.join("/") : path;
    if (!/^[a-z][a-z0-9-]{1,39}$/.test(packageId)) {
      throw new NotFoundError("Not found.");
    }
    const file = await this.packages.file(packageId, version, relative);
    response.setHeader("Content-Type", file.contentType);
    response.setHeader("Content-Security-Policy", WIDGET_UI_CSP);
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    // A package can be replaced at the same version, so browsers check back (the files are small).
    response.setHeader("Cache-Control", "no-cache");
    response.status(200).end(Buffer.from(file.content));
  }
}
