/**
 * Purpose: Keeps the current user's menu up to date.
 * Responsibilities: Load /api/menu, then follow /api/menu/events: replace the menu on each "menu" event,
 *                   reload it when the stream reconnects, and report identity changes ("principal" events).
 * Public APIs: useLiveMenu, flattenMenu
 * Dependencies: react, ../api/http, ../app/types
 * Notes: The stream carries the session cookie it was opened with, so it is reopened whenever the
 *        principal changes (pass a different `identity`). The server filters; this only displays.
 */
import { useEffect, useState } from "react";
import { getJson } from "../api/http.js";
import type { MenuItemView, UserMenu } from "../app/types.js";

/** `menu` is undefined until the first load. */
export function useLiveMenu(identity: string, onPrincipalChanged: () => void): UserMenu | undefined {
  const [menu, setMenu] = useState<UserMenu | undefined>(undefined);

  useEffect(() => {
    let closed = false;
    setMenu(undefined);
    const load = (): void => {
      getJson<UserMenu>("/api/menu").then((next) => { if (!closed) { setMenu(next); } }, () => { /* the stream retries */ });
    };
    load();
    const source = new EventSource("/api/menu/events");
    let dropped = false;
    source.addEventListener("menu", (event: MessageEvent<string>) => {
      setMenu(JSON.parse(event.data) as UserMenu);
    });
    source.addEventListener("principal", () => { onPrincipalChanged(); });
    source.addEventListener("error", () => { dropped = true; });
    source.addEventListener("open", () => {
      if (dropped) {
        dropped = false;
        load();
      }
    });
    return (): void => {
      closed = true;
      source.close();
    };
  }, [identity, onPrincipalChanged]);

  return menu;
}

/** Every item in display order, folders flattened. */
export function flattenMenu(menu: UserMenu): MenuItemView[] {
  return menu.entries.flatMap((entry) => (entry.kind === "folder" ? [...entry.items] : [entry]));
}
