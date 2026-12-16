/**
 * Purpose: Maps a link to the menu app it belongs to: by the app's public address or its ping (internal) address.
 * Responsibilities: Find the visible item whose address or ping address the link is under (same origin, whole path
 *                   segments, longest first); rewrite a link on a ping address onto the item's public address; say
 *                   whether the item opens in a frame (so the link can open there).
 * Public APIs: menuLinkFor, MenuLinkTarget, prefixOf
 * Dependencies: ./menu-types
 * Notes: Pure, unit tested. The caller passes only the items the viewer can see, and checks first that the widget may
 *        open the link at all; a rewritten link stays under the public address the admin set for the item.
 */
import type { SnapshotEntry } from "./menu-types.js";

export interface MenuLinkTarget {
  /** The link to open: rewritten onto the item's public address when it was on its ping address. */
  readonly url: string;
  /** The item to open it in, when one matches and opens in a frame its site allows. */
  readonly itemId: string | null;
}

/** The path of `base` the link is under ("" for the whole origin), or undefined. */
export function prefixOf(base: string, link: URL): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    return undefined;
  }
  const prefix = parsed.pathname.replace(/\/+$/, "");
  const path = link.pathname.replace(/\/+$/, "");
  return parsed.origin === link.origin && (prefix === "" || path === prefix || link.pathname.startsWith(`${prefix}/`)) ? prefix : undefined;
}

export function menuLinkFor(items: readonly SnapshotEntry[], link: string): MenuLinkTarget {
  let target: URL;
  try {
    target = new URL(link);
  } catch {
    return { url: link, itemId: null };
  }
  let best: { readonly item: SnapshotEntry; readonly prefix: string; readonly viaPing: boolean } | undefined;
  for (const item of items) {
    if (item.kind !== "item" || item.url === null) {
      continue;
    }
    for (const [base, viaPing] of [[item.url, false], [item.pingUrl, true]] as const) {
      const prefix = base === null ? undefined : prefixOf(base, target);
      if (prefix !== undefined && (best === undefined || prefix.length > best.prefix.length)) {
        best = { item, prefix, viaPing };
      }
    }
  }
  if (best === undefined || best.item.url === null) {
    return { url: target.href, itemId: null };
  }
  const frame = best.item.openMode === "frame" && best.item.frameStatus !== "blocked" ? best.item.id : null;
  if (!best.viaPing) {
    return { url: target.href, itemId: frame };
  }
  const publicBase = new URL(best.item.url);
  const rest = target.pathname.slice(best.prefix.length);
  const rewritten = new URL(`${publicBase.pathname.replace(/\/+$/, "")}${rest === "" ? "/" : rest}${target.search}${target.hash}`, publicBase.origin);
  return { url: rewritten.href, itemId: frame };
}
