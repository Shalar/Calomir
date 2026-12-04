/**
 * Purpose: Finds the menu app a link belongs to, so a widget's link can open in that app's frame.
 * Responsibilities: Among the viewer's menu items, pick the one whose address the link is under (same origin, the
 *                   item's path as whole segments, the longest winning), or whose ping address has the link's origin.
 * Public APIs: frameItemFor
 * Dependencies: ../app/types
 * Notes: Pure, unit tested. Items are the viewer's own menu, already filtered by the server, so an item the viewer
 *        can't see never matches. A match only means "ask the server": it decides whether the widget may open the
 *        link, rewrites a ping-address link onto the app's public address, and says whether it opens in a frame.
 */
import type { MenuItemView } from "../app/types.js";

function pathOf(url: URL): string {
  return url.pathname.replace(/\/+$/, "");
}

export function frameItemFor(items: readonly MenuItemView[], link: string): MenuItemView | undefined {
  let target: URL;
  try {
    target = new URL(link);
  } catch {
    return undefined;
  }
  let best: { readonly item: MenuItemView; readonly length: number } | undefined;
  for (const item of items) {
    // Apps that open in a tab, or refuse framing, take the new-tab route (which maps ping links too).
    if (item.openMode !== "frame" || item.frameStatus === "blocked") {
      continue;
    }
    if (item.pingOrigin !== null && item.pingOrigin === target.origin && best === undefined) {
      best = { item, length: -1 };
    }
    let base: URL;
    try {
      base = new URL(item.url);
    } catch {
      continue;
    }
    const prefix = pathOf(base);
    const path = pathOf(target);
    const under = base.origin === target.origin && (prefix === "" || path === prefix || target.pathname.startsWith(`${prefix}/`));
    if (under && (best === undefined || prefix.length > best.length)) {
      best = { item, length: prefix.length };
    }
  }
  return best?.item;
}
