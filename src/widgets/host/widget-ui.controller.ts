/**
 * Purpose: Serves widget packages' UI files to their sandboxed iframes.
 * Responsibilities: GET /api/widget-ui/:package/:version/*path with a strict, sandboxing Content-Security-Policy, and
 *                   GET /api/widget-ui/calomir-bootstrap.js, Calomir's own script, which every widget page loads
 *                   before its own code (put first in its <head> as it's served).
 * Public APIs: WidgetUiController, WIDGET_UI_CSP, WIDGET_BOOTSTRAP
 * Dependencies: @nestjs/common, express, ./widget-packages.service
 * Notes: The CSP's "sandbox allow-scripts" keeps the files in an opaque origin even if someone opens one directly in
 *        a tab, so widget code never runs as Calomir (no cookies, no API access). No network access: connect-src
 *        'none'; no nested frames, workers or plugins, which could bring back what the bootstrap removed; and WebRTC
 *        blocked twice (webrtc 'block' where browsers enforce it, and the bootstrap removing its constructors, for
 *        those that don't). Widgets get data only through the host page, and media only through <img>, <video> and
 *        <audio> loading Calomir's media addresses, whose bytes widget code can't read. No referrer leaves a widget
 *        page. CORS is open because module scripts loaded from an opaque origin need it, and these files are only
 *        package code.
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
  // No nested frames, workers or plugins: each would be a fresh realm with what the bootstrap removed (WebRTC).
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  // WebRTC isn't covered by connect-src: a widget could otherwise open a peer connection to a server of its own.
  // Browsers that don't know this directive ignore it; the bootstrap covers them.
  "webrtc 'block'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join("; ");

/** Where the bootstrap is served, and the tag that loads it first in every widget page. */
const BOOTSTRAP_PATH = "/api/widget-ui/calomir-bootstrap.js";
// DNS prefetching off in the page too (as X-DNS-Prefetch-Control does): once off, a page can't turn it back on.
const BOOTSTRAP_TAG = `<meta http-equiv="x-dns-prefetch-control" content="off"><script src="${BOOTSTRAP_PATH}"></script>`;

/**
 * Calomir's script, run before any widget code (a classic script, first in <head>; widgets' module scripts run
 * after it): it removes WebRTC, which Chromium doesn't let the CSP block, for good (non-configurable). With no other
 * realm to get it back from (no frames, workers or popups), a widget can't open a peer connection.
 */
export const WIDGET_BOOTSTRAP = `"use strict";
(function () {
  var names = ["RTCPeerConnection", "webkitRTCPeerConnection", "mozRTCPeerConnection", "RTCDataChannel", "RTCIceCandidate",
    "RTCSessionDescription", "RTCRtpSender", "RTCRtpReceiver", "RTCRtpTransceiver", "RTCDtlsTransport", "RTCIceTransport",
    "RTCSctpTransport", "RTCCertificate", "RTCDTMFSender", "RTCTrackEvent", "RTCPeerConnectionIceEvent", "RTCDataChannelEvent"];
  for (var i = 0; i < names.length; i += 1) {
    try {
      Object.defineProperty(window, names[i], { value: undefined, writable: false, configurable: false, enumerable: false });
    } catch (ignored) {
      // Already gone, or not this browser's.
    }
  }
})();
`;

/** A widget page with Calomir's bootstrap first in its <head> (or before everything, without one). */
function withBootstrap(html: string): string {
  const head = /<head(\s[^>]*)?>/i.exec(html);
  return head === null ? `${BOOTSTRAP_TAG}${html}` : `${html.slice(0, head.index + head[0].length)}${BOOTSTRAP_TAG}${html.slice(head.index + head[0].length)}`;
}

/** The headers every widget UI file carries. */
function uiHeaders(response: Response, type: string): void {
  response.setHeader("Content-Type", type);
  response.setHeader("Content-Security-Policy", WIDGET_UI_CSP);
  response.setHeader("Referrer-Policy", "no-referrer");
  // No DNS lookups for addresses in the page (a <link rel="dns-prefetch">): a lookup's name can carry data.
  response.setHeader("X-DNS-Prefetch-Control", "off");
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  // A package can be replaced at the same version, so browsers check back (the files are small).
  response.setHeader("Cache-Control", "no-cache");
}

@Controller("api/widget-ui")
@Public()
export class WidgetUiController {
  public constructor(@Inject(WidgetPackagesService) private readonly packages: WidgetPackagesService) {}

  @Get("calomir-bootstrap.js")
  public bootstrap(@Res() response: Response): void {
    uiHeaders(response, "text/javascript; charset=utf-8");
    response.status(200).end(WIDGET_BOOTSTRAP);
  }

  @Get(":package/:version/*path")
  public async file(@Param("package") packageId: string, @Param("version") version: string, @Param("path") path: string | string[], @Res() response: Response): Promise<void> {
    const relative = Array.isArray(path) ? path.join("/") : path;
    if (!/^[a-z][a-z0-9-]{1,39}$/.test(packageId)) {
      throw new NotFoundError("Not found.");
    }
    const file = await this.packages.file(packageId, version, relative);
    uiHeaders(response, file.contentType);
    // Every page gets Calomir's bootstrap first.
    const content = file.contentType.startsWith("text/html") ? Buffer.from(withBootstrap(Buffer.from(file.content).toString("utf8"))) : Buffer.from(file.content);
    response.status(200).end(content);
  }
}
