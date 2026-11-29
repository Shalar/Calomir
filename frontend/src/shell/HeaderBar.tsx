/**
 * Purpose: The bar above the main area.
 * Responsibilities: Show what's open, frame controls for the active item (close, reload, open in a new tab),
 *                   and the account menu: Security, About and Sign out (Sign in and About for guests).
 * Public APIs: HeaderBar
 * Dependencies: react, react-router, ../app/types
 * Notes: The frame controls only act on this browser's open frames; nothing here changes the menu.
 */
import { useEffect, useRef, useState, type JSX } from "react";
import { Link } from "react-router";
import { AboutDialog } from "../app/AboutDialog.js";
import type { Me, MenuItemView } from "../app/types.js";

interface HeaderBarProps {
  readonly me: Me;
  readonly title: string;
  readonly activeItem: MenuItemView | undefined;
  readonly onClose: () => void;
  readonly onReload: () => void;
  readonly onSignOut: () => void;
  /** False on the sign-in page itself, so the form's button is the only "Sign in". */
  readonly showSignIn: boolean;
}

export function HeaderBar(props: HeaderBarProps): JSX.Element {
  const item = props.activeItem;
  return (
    <header className="headerbar">
      <div className="headerbar-title">{props.title}</div>
      {item === undefined ? null : (
        <div className="frame-controls" role="toolbar" aria-label="Frame controls">
          <button type="button" className="icon-button" aria-label={`Close ${item.label}`} title="Close" onClick={props.onClose}><i className="fa-solid fa-xmark" aria-hidden="true" /></button>
          <button type="button" className="icon-button" aria-label={`Reload ${item.label}`} title="Reload" onClick={props.onReload}><i className="fa-solid fa-rotate-right" aria-hidden="true" /></button>
          <a className="icon-button" href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${item.label} in a new tab`} title="Open in a new tab"><i className="fa-solid fa-up-right-from-square" aria-hidden="true" /></a>
        </div>
      )}
      <div className="headerbar-spacer" />
      <AccountMenu me={props.me} showSignIn={props.showSignIn} onSignOut={props.onSignOut} />
    </header>
  );
}

/**
 * The menu in the top right: the user's name (or "Guest" when signed out) opening Security, About and Sign out
 * (Sign in and About for guests). Closes on Escape, a click outside, or choosing an item.
 */
function AccountMenu(props: { readonly me: Me; readonly showSignIn: boolean; readonly onSignOut: () => void }): JSX.Element {
  const [open, setOpen] = useState(false);
  const [about, setAbout] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) {
      return;
    }
    const closeOnOutside = (event: MouseEvent): void => {
      if (root.current !== null && !root.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return (): void => {
      document.removeEventListener("mousedown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);
  const guest = props.me.principal.kind === "guest";
  const name = props.me.principal.kind === "guest" ? "Guest" : props.me.principal.displayName;
  return (
    <div className="account" ref={root}>
      <button type="button" className="account-button" aria-expanded={open} aria-haspopup="menu" onClick={() => { setOpen(!open); }}>
        <i className={`fa-solid ${guest ? "fa-user" : "fa-circle-user"}`} aria-hidden="true" /> {name}
      </button>
      {open ? (
        <div className="account-menu" role="menu" onClick={() => { setOpen(false); }}>
          {guest
            ? (props.showSignIn ? <Link role="menuitem" to="/">Sign in</Link> : null)
            : <Link role="menuitem" to="/account/security">Security</Link>}
          <button type="button" role="menuitem" className="link-button" onClick={() => { setAbout(true); }}>About</button>
          {guest ? null : <button type="button" role="menuitem" className="link-button" onClick={props.onSignOut}>Sign out</button>}
        </div>
      ) : null}
      {about ? <AboutDialog onClose={() => { setAbout(false); }} /> : null}
    </div>
  );
}
