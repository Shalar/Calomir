/**
 * Purpose: Minimal client-side routing on the URL path (no library).
 * Responsibilities: Expose the current path as React state, navigate with pushState, and follow back/forward.
 * Public APIs: usePath, navigate
 * Dependencies: react
 * Notes: The server serves index.html for every non-API path, so deep links and reloads work.
 */
import { useEffect, useState } from "react";

const EVENT = "calomir:navigate";

export function navigate(path: string): void {
  if (path !== window.location.pathname + window.location.search) {
    window.history.pushState(null, "", path);
    window.dispatchEvent(new Event(EVENT));
  }
}

export function usePath(): string {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const update = (): void => { setPath(window.location.pathname); };
    window.addEventListener("popstate", update);
    window.addEventListener(EVENT, update);
    return (): void => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(EVENT, update);
    };
  }, []);
  return path;
}
