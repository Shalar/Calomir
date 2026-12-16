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
 *        Lookups the CSP can't cover: a host name can carry data to whoever runs its DNS servers. DNS prefetching is
 *        off (header and meta tag); a file that asks for a connection hint or a srcdoc frame isn't served (as at
 *        install: ./connection-hints); and the bootstrap refuses them when they're built while the widget runs: a
 *        link's rel of preconnect or dns-prefetch (however it's set, or HTML that holds one), any srcdoc frame (its page
 *        would have no bootstrap; srcdoc isn't fetched, so frame-src 'none' doesn't stop it), and XSLT (which can
 *        build attributes from pieces). Its guards can't be put back: they're fixed in place, and a frame a widget
 *        makes gets its own opaque origin, so the untouched originals there can't be reached.
 */
import { Controller, Get, Inject, Param, Res } from "@nestjs/common";
import type { Response } from "express";
import { ForbiddenError, NotFoundError } from "../../errors/app-errors.js";
import { Public } from "../../permissions/route-access.js";
import { servedFileProblem } from "./widget-package-reader.js";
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
(function () {
  // Host-name lookups no CSP covers: connection hints, and frames made from inline HTML (which have no bootstrap).
  var REFUSED = /preconnect|dns-prefetch|srcdoc/i;
  var refusal = "Calomir doesn't let widgets ask the browser to reach other sites (preconnect, dns-prefetch) or make frames from inline HTML (srcdoc).";
  var fromCode = function (code) { return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ""; };
  // Text the way the HTML parser reads it: character references decoded.
  var plain = function (text) {
    return text.replace(/&#x([0-9a-f]{1,8});?/gi, function (all, hex) { return fromCode(parseInt(hex, 16)); })
      .replace(/&#([0-9]{1,10});?/g, function (all, digits) { return fromCode(parseInt(digits, 10)); });
  };
  // Each value becomes text once, is checked, and that same text is used: a value can't change between the two.
  var checked = function (value) {
    var text = String(value);
    if (REFUSED.test(plain(text))) {
      throw new TypeError(refusal);
    }
    return text;
  };
  var attributeValue = function (name, value) {
    var local = name.toLowerCase().slice(name.lastIndexOf(":") + 1);
    if (local === "srcdoc") {
      throw new TypeError(refusal);
    }
    return local === "rel" ? checked(value) : value;
  };
  var fix = function (owner, name, descriptor) {
    try {
      Object.defineProperty(owner, name, descriptor);
    } catch (ignored) {
      // Not this browser's.
    }
  };
  var setter = function (owner, name, guard) {
    var found = owner && Object.getOwnPropertyDescriptor(owner, name);
    if (found && found.set) {
      var set = found.set;
      fix(owner, name, { get: found.get, set: function (value) { set.call(this, guard.call(this, value)); }, enumerable: found.enumerable, configurable: false });
    }
  };
  var method = function (owner, name, wrap) {
    if (owner && typeof owner[name] === "function") {
      fix(owner, name, { value: wrap(owner[name]), writable: false, enumerable: false, configurable: false });
    }
  };
  var refuse = function () { throw new TypeError(refusal); };
  var element = window.Element && Element.prototype;
  var shadow = window.ShadowRoot && ShadowRoot.prototype;
  var documents = window.Document && Document.prototype;
  // Attributes: a rel of a refused kind, or any srcdoc.
  method(element, "setAttribute", function (original) { return function (name, value) { var text = String(name); return original.call(this, text, attributeValue(text, value)); }; });
  method(element, "setAttributeNS", function (original) { return function (space, name, value) { var text = String(name); return original.call(this, space, text, attributeValue(text, value)); }; });
  method(element, "toggleAttribute", function (original) { return function (name, force) { var text = String(name); attributeValue(text, ""); return arguments.length > 1 ? original.call(this, text, force) : original.call(this, text); }; });
  method(documents, "createAttribute", function (original) { return function (name) { var text = String(name); attributeValue(text, ""); return original.call(this, text); }; });
  method(documents, "createAttributeNS", function (original) { return function (space, name) { var text = String(name); attributeValue(text, ""); return original.call(this, space, text); }; });
  var attributeNode = function (value) { return this.nodeType === 2 ? attributeValue(this.name, value) : value; };
  setter(window.Attr && Attr.prototype, "value", attributeNode);
  setter(window.Node && Node.prototype, "nodeValue", attributeNode);
  setter(window.Node && Node.prototype, "textContent", attributeNode);
  setter(window.HTMLLinkElement && HTMLLinkElement.prototype, "rel", checked);
  setter(window.HTMLIFrameElement && HTMLIFrameElement.prototype, "srcdoc", refuse);
  // Token lists (a link's relList among them).
  var tokens = window.DOMTokenList && DOMTokenList.prototype;
  setter(tokens, "value", checked);
  method(tokens, "add", function (original) { return function () { return original.apply(this, Array.prototype.map.call(arguments, checked)); }; });
  method(tokens, "replace", function (original) { return function (old, token) { return original.call(this, old, checked(token)); }; });
  method(tokens, "toggle", function (original) { return function (token, force) { var text = checked(token); return arguments.length > 1 ? original.call(this, text, force) : original.call(this, text); }; });
  // HTML from text: no refused word in it at all.
  setter(element, "innerHTML", checked);
  setter(element, "outerHTML", checked);
  setter(shadow, "innerHTML", checked);
  method(element, "insertAdjacentHTML", function (original) { return function (where, html) { return original.call(this, where, checked(html)); }; });
  var withHtml = function (original) { return function (html, options) { return original.call(this, checked(html), options); }; };
  method(element, "setHTMLUnsafe", withHtml);
  method(element, "setHTML", withHtml);
  method(shadow, "setHTMLUnsafe", withHtml);
  method(shadow, "setHTML", withHtml);
  method(window.Document, "parseHTMLUnsafe", withHtml);
  method(window.Document, "parseHTML", withHtml);
  method(window.Range && Range.prototype, "createContextualFragment", function (original) { return function (html) { return original.call(this, checked(html)); }; });
  method(window.DOMParser && DOMParser.prototype, "parseFromString", function (original) { return function (text, type) { return original.call(this, checked(text), type); }; });
  var writer = function (original) { return function () { return original.call(this, checked(Array.prototype.join.call(arguments, ""))); }; };
  method(documents, "write", writer);
  method(documents, "writeln", writer);
  // XSLT can build an attribute from pieces.
  fix(window, "XSLTProcessor", { value: undefined, writable: false, configurable: false, enumerable: false });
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
    // Installed before Calomir checked for them: a file that would reach out by itself isn't served.
    const problem = servedFileProblem(file.contentType, Buffer.from(file.content));
    if (problem !== undefined) {
      throw new ForbiddenError(`ui/${relative}: ${problem}`);
    }
    uiHeaders(response, file.contentType);
    // Every page gets Calomir's bootstrap first.
    const content = file.contentType.startsWith("text/html") ? Buffer.from(withBootstrap(Buffer.from(file.content).toString("utf8"))) : Buffer.from(file.content);
    response.status(200).end(content);
  }
}
