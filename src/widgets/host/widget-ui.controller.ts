/**
 * Purpose: Serves widget packages' UI files to their sandboxed iframes.
 * Responsibilities: GET /api/widget-ui/:package/:version/*path with a strict, sandboxing Content-Security-Policy.
 * Public APIs: WidgetUiController, WIDGET_UI_CSP, widgetUiCsp
 * Dependencies: @nestjs/common, express, ./widget-packages.service
 * Notes: The CSP's "sandbox allow-scripts" keeps the files in an opaque origin even if someone opens one directly in
 *        a tab, so widget code never runs as Calomir (no cookies, no API access). No network access but Calomir's own
 *        media addresses (connect-src scoped to /api/widget-media/, for players such as hls.js; webrtc 'block' where
 *        browsers support it): widgets get data only through the host page. CORS is
 *        open because module scripts loaded from an opaque origin need it, and these files are only package code.
 */
import { Controller, Get, Inject, Param, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { CurrentRequest } from "../../permissions/current-request.js";
import { NotFoundError } from "../../errors/app-errors.js";
import { Public } from "../../permissions/route-access.js";
import { WidgetPackagesService } from "./widget-packages.service.js";

/**
 * The widget frame's CSP. `host` (Calomir's, from the request) lets a player in the widget fetch Calomir's media
 * addresses and nothing else; without a usable one, the widget can fetch nothing at all.
 */
export function widgetUiCsp(host: string | undefined): string {
  // A host without a scheme matches the page's own scheme, so this holds behind a TLS proxy too.
  const media = host !== undefined && /^[A-Za-z0-9.-]{1,253}(:\d{1,5})?$/.test(host) ? `${host}/api/widget-media/` : "'none'";
  return WIDGET_UI_CSP.replace("connect-src 'none'", `connect-src ${media}`);
}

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
  public async file(@Param("package") packageId: string, @Param("version") version: string, @Param("path") path: string | string[], @CurrentRequest() request: Request, @Res() response: Response): Promise<void> {
    const relative = Array.isArray(path) ? path.join("/") : path;
    if (!/^[a-z][a-z0-9-]{1,39}$/.test(packageId)) {
      throw new NotFoundError("Not found.");
    }
    const file = await this.packages.file(packageId, version, relative);
    response.setHeader("Content-Type", file.contentType);
    response.setHeader("Content-Security-Policy", widgetUiCsp(request.headers.host));
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    // A package can be replaced at the same version, so browsers check back (the files are small).
    response.setHeader("Cache-Control", "no-cache");
    response.status(200).end(Buffer.from(file.content));
  }
}
