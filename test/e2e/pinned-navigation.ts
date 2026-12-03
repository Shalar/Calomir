/**
 * Purpose: Browser contexts with the navigation sidebar pinned open, for desktop browser tests.
 * Responsibilities: Set the sidebar's pinned preference before any page script runs, so the sidebar never widens
 *                   over the page on hover; give a new desktop page (or context) with it set.
 * Public APIs: pinNavigation, pinnedContext
 * Dependencies: @playwright/test
 * Notes: A new page's pointer rests at (0, 0), over the sidebar. Unpinned, the sidebar then overlays the page and
 *        takes clicks meant for buttons beneath it, which made tests fail now and then. Tests of the hover overlay
 *        itself (shell-layout) and of phones (mobile) don't use this. The key matches PINNED_KEY in
 *        frontend/src/shell/AppShell.tsx.
 */
import type { Browser, BrowserContext } from "@playwright/test";

const PINNED_KEY = "calomir.navPinned";

/** Pins the sidebar for every page of the context, from the first script on. */
export async function pinNavigation(context: BrowserContext): Promise<void> {
  await context.addInitScript((key: string) => {
    try {
      window.localStorage.setItem(key, "1");
    } catch {
      // Storage can be unavailable on some error pages; nothing to pin there.
    }
  }, PINNED_KEY);
}

/** A new browser context with the sidebar pinned. */
export async function pinnedContext(browser: Browser, options: Parameters<Browser["newContext"]>[0] = {}): Promise<BrowserContext> {
  const context = await browser.newContext(options);
  await pinNavigation(context);
  return context;
}
