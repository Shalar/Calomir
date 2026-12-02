/**
 * Purpose: Keeps Settings and Account loaded while another page or app is shown, like an opened app.
 * Responsibilities: Remember the last address inside an area (/settings, /account) so it can stay mounted, routed
 *                   at that address, while hidden; count each time it's shown again (RevealContext), so pages reload
 *                   their data on return and nobody edits from a stale picture.
 * Public APIs: useKeptLocation, RevealContext
 * Dependencies: react, react-router
 * Notes: Typed values (an open dialog, a secret being entered) live only in component state: in memory, gone on
 *        sign-out or when the tab closes. The server refuses stale writes anyway.
 */
import { createContext, useEffect, useRef, useState } from "react";
import type { Location } from "react-router";

/** Bumped each time a kept area is shown again; useResource reloads when it changes. */
export const RevealContext = createContext(0);

export interface KeptLocation {
  /** The area's last address, or undefined when it was never opened (or was closed). */
  readonly location: Location | undefined;
  /** True while the current address is inside the area. */
  readonly active: boolean;
  /** Increases each time the area is shown again after being hidden. */
  readonly reveals: number;
  /** Unmounts the area (its close button). */
  readonly close: () => void;
}

export function useKeptLocation(current: Location, prefix: string, enabled: boolean): KeptLocation {
  const active = enabled && (current.pathname === prefix || current.pathname.startsWith(`${prefix}/`));
  const [kept, setKept] = useState<Location | undefined>(undefined);
  const [reveals, setReveals] = useState(0);
  const wasActive = useRef(active);
  useEffect(() => {
    if (active) {
      setKept(current);
    }
    if (!enabled) {
      setKept(undefined);
    }
  }, [active, enabled, current]);
  useEffect(() => {
    if (active && !wasActive.current) {
      setReveals((count) => count + 1);
    }
    wasActive.current = active;
  }, [active]);
  return { location: active ? current : kept, active, reveals, close: (): void => { setKept(undefined); } };
}
