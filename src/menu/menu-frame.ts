/**
 * Purpose: The page a menu app is framed in: a Calomir page of its own, so the rest of Calomir can tell the browser
 *          its frames may only load Calomir (frame-src 'self'), and a widget's frame can't be navigated anywhere else.
 * Responsibilities: Decide where an item's frame goes (its address, or a page under it a widget's link asked for);
 *                   decide whether a request for the page comes from Calomir's own page; and write the page: one frame,
 *                   sandboxed as menu apps always were, under a policy that lets it frame any http(s) site.
 * Public APIs: frameAddress, fromCalomir, framePage, MENU_FRAME_CSP, MENU_APP_SANDBOX
 * Dependencies: ./menu-links (prefixOf), ./menu-types
 * Notes: Pure, unit tested. Why a page of its own: a frame's navigations are checked against the frame-src of the page
 *        holding it, even ones the frame starts itself, and a sandbox can't stop a frame navigating itself. Calomir's
 *        pages say frame-src 'self', so a widget that sets its own location to another site is refused before the
 *        request leaves. Menu apps need any site, so they sit in this page, which says frame-src http: https:. A
 *        widget can't use it as a way out: it only frames an app the viewer has, at that app's address or under it,
 *        and only for a request from Calomir's own page (Sec-Fetch-Site, or on plain http, where browsers don't send
 *        it, a Referer from Calomir: widget pages send none).
 */
import { prefixOf } from "./menu-links.js";
import type { UserMenuItem } from "./menu-types.js";

/** What a menu app's frame may do: run, keep its own storage, submit forms, open popups and downloads. */
export const MENU_APP_SANDBOX = "allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";

/** The frame page's own policy: no scripts or anything else of its own, one frame of any http(s) site. */
export const MENU_FRAME_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "frame-src http: https:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join("; ");

/**
 * Where an item's frame goes: `to` (a widget's link, already allowed and mapped by the link route) when it's under the
 * item's address, else the item's address; undefined when the item doesn't open in a frame or `to` isn't its.
 */
export function frameAddress(item: UserMenuItem, to: string | undefined): string | undefined {
  if (item.openMode !== "frame" || item.frameStatus === "blocked") {
    return undefined;
  }
  if (to === undefined) {
    return item.url;
  }
  let target: URL;
  try {
    target = new URL(to);
  } catch {
    return undefined;
  }
  return (target.protocol === "http:" || target.protocol === "https:") && prefixOf(item.url, target) !== undefined ? target.href : undefined;
}

/** Whether the request for a frame page comes from Calomir's own page (and not from a widget's frame, or elsewhere). */
export function fromCalomir(headers: Readonly<Record<string, string | string[] | undefined>>, host: string | undefined): boolean {
  const one = (name: string): string | undefined => { const value = headers[name]; return Array.isArray(value) ? value[0] : value; };
  const site = one("sec-fetch-site");
  if (site !== undefined) {
    return site === "same-origin";
  }
  // Plain http: no Sec-Fetch headers. Calomir's pages send their address as the Referer; widget pages send none.
  const referer = one("referer");
  if (referer === undefined || host === undefined) {
    return false;
  }
  try {
    return new URL(referer).host === host;
  } catch {
    return false;
  }
}

const escape = (text: string): string => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The frame page: the app's frame filling it. */
export function framePage(address: string, label: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(label)}</title>`
    + "<style>html,body,iframe{margin:0;padding:0;border:0;width:100%;height:100%;display:block;overflow:hidden}</style></head>"
    + `<body><iframe src="${escape(address)}" title="${escape(label)}" sandbox="${MENU_APP_SANDBOX}" referrerpolicy="no-referrer-when-downgrade"></iframe></body></html>`;
}
