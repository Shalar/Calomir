/**
 * Purpose: Decides which links a widget may open (host.openLink).
 * Responsibilities: Allow a link only if it's on the origin of one of the widget's service entries, or (https only)
 *                   starts with one of the link prefixes its manifest declares; normalise it.
 * Public APIs: allowedLink
 * Dependencies: ./widget-manifest
 * Notes: Pure. Only http(s) links without user names or passwords pass, so a widget can't open javascript:, data: or
 *        file: links, or links that smuggle credentials. Calomir opens allowed links itself, in a new tab without an
 *        opener, from its own redirect route; the widget's sandbox stays as it is.
 */
import type { ServiceEntry, WidgetManifest } from "./widget-manifest.js";

/** The link, normalised, if the widget may open it; undefined otherwise. */
export function allowedLink(manifest: WidgetManifest, entries: readonly ServiceEntry[], link: string): string | undefined {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return undefined;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username !== "" || url.password !== "") {
    return undefined;
  }
  const onService = entries.some((entry) => {
    try {
      return new URL(entry.url).origin === url.origin;
    } catch {
      return false;
    }
  });
  const declared = url.protocol === "https:" && manifest.links.some((prefix) => url.href.startsWith(prefix));
  return onService || declared ? url.href : undefined;
}
