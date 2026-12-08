/**
 * Purpose: A "More" button opening a short menu of less-used actions, so a row offers only its everyday ones.
 * Responsibilities: Open below the button (above, when there's no room), always fully on screen (measured once
 *                   drawn, then moved into place), rendered outside tables and cards so nothing clips it; work from the keyboard (arrow keys move, Enter chooses, Escape and Tab close)
 *                   and close on choosing, clicking elsewhere, scrolling or resizing; give focus back to the button.
 * Public APIs: MoreMenu, MoreMenuItem
 * Dependencies: react, react-dom (createPortal), ./dialog-host
 * Notes: An item that needs confirming (Delete) opens the page's ConfirmDialog, like a button would.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type JSX, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useDialogHost } from "./dialog-host.js";

export interface MoreMenuItem {
  readonly label: string;
  readonly onSelect: () => void;
  /** Shown in the danger colour (Delete). */
  readonly danger?: boolean;
}

interface Place {
  readonly top: number;
  readonly left: number;
  /** False until the menu has been measured and moved fully on screen; it's invisible until then. */
  readonly settled: boolean;
}

/** Space kept between the menu and the screen's edges. */
const EDGE = 8;

/** The visible part of the screen (on a phone, the zoomed-in part), in the page's coordinates. */
function visibleArea(): { readonly left: number; readonly top: number; readonly width: number; readonly height: number } {
  const view = window.visualViewport;
  return view === null ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight } : { left: view.offsetLeft, top: view.offsetTop, width: view.width, height: view.height };
}

export function MoreMenu(props: { readonly label: string; readonly accessibleName: string; readonly items: readonly MoreMenuItem[] }): JSX.Element | null {
  const [place, setPlace] = useState<Place | undefined>(undefined);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const host = useDialogHost();
  const close = (refocus: boolean): void => {
    setPlace(undefined);
    if (refocus) {
      button.current?.focus();
    }
  };
  const open = (): void => {
    const rect = button.current?.getBoundingClientRect();
    if (rect !== undefined) {
      // A first guess, invisible: the menu is measured once drawn and then moved into place.
      setPlace({ top: rect.bottom + 4, left: rect.left, settled: false });
    }
  };
  // Once drawn: below the button with right edges aligned, above it when the screen ends first, and always fully on
  // screen. Moving by the difference between where it should be and where it landed works whatever positions it.
  useLayoutEffect(() => {
    const drawn = menu.current?.getBoundingClientRect();
    const anchor = button.current?.getBoundingClientRect();
    if (place === undefined || place.settled || drawn === undefined || anchor === undefined) {
      return;
    }
    const area = visibleArea();
    const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(value, high));
    const left = clamp(anchor.right - drawn.width, area.left + EDGE, area.left + area.width - drawn.width - EDGE);
    const below = anchor.bottom + 4;
    const above = anchor.top - 4 - drawn.height;
    const fitsBelow = below + drawn.height <= area.top + area.height - EDGE;
    const top = fitsBelow ? below : above >= area.top + EDGE ? above : clamp(below, area.top + EDGE, area.top + area.height - drawn.height - EDGE);
    setPlace({ top: place.top + (top - drawn.top), left: place.left + (left - drawn.left), settled: true });
  }, [place]);
  useEffect(() => {
    if (place?.settled !== true) {
      return undefined;
    }
    menu.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    const outside = (event: MouseEvent): void => {
      const target = event.target as Node;
      if (menu.current?.contains(target) !== true && button.current?.contains(target) !== true) {
        close(false);
      }
    };
    const away = (): void => { close(false); };
    document.addEventListener("mousedown", outside);
    window.addEventListener("resize", away);
    window.addEventListener("scroll", away, true);
    return (): void => {
      document.removeEventListener("mousedown", outside);
      window.removeEventListener("resize", away);
      window.removeEventListener("scroll", away, true);
    };
  }, [place]);
  if (props.items.length === 0) {
    return null;
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
    const at = items.findIndex((item) => item === document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab") {
      close(false);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    }
  };
  return (
    <>
      <button ref={button} type="button" className="secondary" aria-label={props.accessibleName} aria-haspopup="menu" aria-expanded={place !== undefined}
        aria-controls={place === undefined ? undefined : id} onClick={() => { if (place === undefined) { open(); } else { close(true); } }}>
        {props.label} <i className="fa-solid fa-caret-down" aria-hidden="true" />
      </button>
      {place === undefined ? null : createPortal(
        <div ref={menu} id={id} className="card more-menu" role="menu" aria-label={props.accessibleName} style={{ top: place.top, left: place.left, visibility: place.settled ? "visible" : "hidden" }} onKeyDown={onKeyDown}>
          {props.items.map((item) => (
            <button key={item.label} type="button" role="menuitem" className={item.danger === true ? "danger" : undefined}
              onClick={() => { close(true); item.onSelect(); }}>{item.label}</button>
          ))}
        </div>,
        host,
      )}
    </>
  );
}
