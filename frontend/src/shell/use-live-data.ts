/**
 * Purpose: Keeps the menu and the Home widgets current over one event stream.
 * Responsibilities: Load the menu and widget list, follow the server's "menu" and "widgets" events, reload both after
 *                   a dropped connection, and report when the session changed (signed out elsewhere).
 * Public APIs: useLiveData, LiveData, flattenMenu
 * Dependencies: react, ../api/http, ../app/types
 * Notes: One EventSource for both (browsers allow few connections per site). The server filters both per viewer.
 */
import { useEffect, useState } from "react";
import { getJson } from "../api/http.js";
import type { MenuItemView, UserMenu, WidgetSummary } from "../app/types.js";

export interface LiveData {
  /** undefined until the first load. */
  readonly menu: UserMenu | undefined;
  readonly widgets: readonly WidgetSummary[] | undefined;
}

export function useLiveData(identity: string, onPrincipalChanged: () => void): LiveData {
  const [menu, setMenu] = useState<UserMenu | undefined>(undefined);
  const [widgets, setWidgets] = useState<readonly WidgetSummary[] | undefined>(undefined);

  useEffect(() => {
    let closed = false;
    setMenu(undefined);
    setWidgets(undefined);
    const load = (): void => {
      getJson<UserMenu>("/api/menu").then((next) => { if (!closed) { setMenu(next); } }, () => { /* the stream retries */ });
      getJson<WidgetSummary[]>("/api/widgets").then((next) => { if (!closed) { setWidgets(next); } }, () => { if (!closed) { setWidgets([]); } });
    };
    load();
    const source = new EventSource("/api/menu/events");
    let dropped = false;
    source.addEventListener("menu", (event: MessageEvent<string>) => { setMenu(JSON.parse(event.data) as UserMenu); });
    source.addEventListener("widgets", (event: MessageEvent<string>) => { setWidgets(JSON.parse(event.data) as WidgetSummary[]); });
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

  return { menu, widgets };
}

/** Every item in display order, folders flattened. */
export function flattenMenu(menu: UserMenu): MenuItemView[] {
  return menu.entries.flatMap((entry) => (entry.kind === "folder" ? [...entry.items] : [entry]));
}
