/**
 * Purpose: Remembers which menu items are open as frames in this browser.
 * Responsibilities: Keep the ordered list of open item ids (saved in localStorage), open and close items,
 *                   and drop items that are no longer in the user's menu.
 * Public APIs: useOpenFrames, OpenFrames
 * Dependencies: react
 * Notes: Frames stay mounted until closed, so switching between items keeps each app's state.
 */
import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "calomir.openFrames";

export interface OpenFrames {
  readonly ids: readonly string[];
  readonly open: (id: string) => void;
  /** Closes an item and returns the id to show next (the neighbour), if any. */
  readonly close: (id: string) => string | undefined;
}

function readStored(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

export function useOpenFrames(visibleIds: ReadonlySet<string>, menuLoaded: boolean): OpenFrames {
  const [ids, setIds] = useState<string[]>(readStored);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
    } catch {
      // Storage can be unavailable (private mode); frames then just aren't remembered.
    }
  }, [ids]);

  useEffect(() => {
    if (menuLoaded) {
      setIds((current) => (current.every((id) => visibleIds.has(id)) ? current : current.filter((id) => visibleIds.has(id))));
    }
  }, [visibleIds, menuLoaded]);

  const open = useCallback((id: string): void => {
    setIds((current) => (current.includes(id) ? current : [...current, id]));
  }, []);

  const close = useCallback((id: string): string | undefined => {
    const index = ids.indexOf(id);
    const rest = ids.filter((entry) => entry !== id);
    setIds(rest);
    return rest[Math.max(0, index - 1)];
  }, [ids]);

  return { ids, open, close };
}
