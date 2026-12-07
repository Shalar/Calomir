/**
 * Purpose: A "More" button opening a short menu of less-used actions, so a row offers only its everyday ones.
 * Responsibilities: Open below the button (above, when there's no room), rendered outside tables and cards so
 *                   nothing clips it; work from the keyboard (arrow keys move, Enter chooses, Escape and Tab close)
 *                   and close on choosing, clicking elsewhere, scrolling or resizing; give focus back to the button.
 * Public APIs: MoreMenu, MoreMenuItem
 * Dependencies: react, react-dom (createPortal), ./dialog-host
 * Notes: An item that needs confirming (Delete) opens the page's ConfirmDialog, like a button would.
 */
import { useEffect, useId, useRef, useState, type JSX, type KeyboardEvent } from "react";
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
  readonly right: number;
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
    if (rect === undefined) {
      return;
    }
    // Below the button, right edges aligned; above it when the screen ends first.
    const below = rect.bottom + 4;
    const height = 44 * props.items.length + 16;
    setPlace({ top: below + height > window.innerHeight && rect.top - height - 4 > 0 ? rect.top - height - 4 : below, right: Math.max(8, window.innerWidth - rect.right) });
  };
  useEffect(() => {
    if (place === undefined) {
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
        <div ref={menu} id={id} className="card more-menu" role="menu" aria-label={props.accessibleName} style={{ top: place.top, right: place.right }} onKeyDown={onKeyDown}>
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
