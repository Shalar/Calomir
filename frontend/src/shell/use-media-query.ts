/**
 * Purpose: Follow a CSS media query from React (phone width, whether the device can hover).
 * Responsibilities: Return whether the query matches now, and re-render when that changes.
 * Public APIs: useMediaQuery, NARROW_QUERY, HOVER_QUERY
 * Dependencies: react
 * Notes: Keep NARROW_QUERY in step with the max-width media query in styles.css.
 */
import { useEffect, useState } from "react";

/** Phone-width layout: the sidebar becomes a drawer. */
export const NARROW_QUERY = "(max-width: 760px)";
/** A real pointer that hovers (mouse or trackpad): only then does hovering widen the sidebar. */
export const HOVER_QUERY = "(hover: hover) and (pointer: fine)";

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const changed = (): void => { setMatches(list.matches); };
    changed();
    list.addEventListener("change", changed);
    return (): void => { list.removeEventListener("change", changed); };
  }, [query]);
  return matches;
}
