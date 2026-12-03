/**
 * Purpose: The bar above the main area.
 * Responsibilities: The phone-width drawer button, the instance's logo and name, what's open, frame controls for
 *                   the active item (close, reload, open in a new tab), and the account menu: Account, About and
 *                   Sign out (Sign in and About for guests).
 * Public APIs: HeaderBar
 * Dependencies: react, react-router, ../app/types
 * Notes: The frame controls only act on this browser's open frames; nothing here changes the menu.
 */
import { useEffect, useRef, useState, type JSX, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { AboutDialog } from "../app/AboutDialog.js";
import { BrandMark } from "./BrandMark.js";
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
  /** Phone widths: the navigation drawer's state and its toggle (the button is hidden on wider screens). */
  readonly drawerOpen: boolean;
  readonly onToggleDrawer: () => void;
  /** The drawer button, so focus can return to it when the drawer closes. */
  readonly drawerToggleRef: RefObject<HTMLButtonElement | null>;
  /** On Settings or Account (kept loaded while other things are shown): closes it. */
  readonly onCloseArea?: (() => void) | undefined;
}

export function HeaderBar(props: HeaderBarProps): JSX.Element {
  const { t } = useTranslation();
  const item = props.activeItem;
  return (
    <header className="headerbar">
      <button type="button" ref={props.drawerToggleRef} className="icon-button drawer-toggle" aria-expanded={props.drawerOpen}
        aria-label={props.drawerOpen ? t("shell.closeNavigation") : t("shell.openNavigation")} onClick={props.onToggleDrawer}>
        <i className={`fa-solid ${props.drawerOpen ? "fa-xmark" : "fa-bars"}`} aria-hidden="true" />
      </button>
      <Link to="/" className="headerbar-brand" title={t("shell.home")}><BrandMark /></Link>
      <div className="headerbar-title">{props.title}</div>
      {props.onCloseArea === undefined ? null : (
        <div className="frame-controls" role="toolbar" aria-label={t("shell.frameControls")}>
          <button type="button" className="icon-button" aria-label={t("shell.closeItem", { label: props.title })} title={t("shell.close")} onClick={props.onCloseArea}><i className="fa-solid fa-xmark" aria-hidden="true" /></button>
        </div>
      )}
      {item === undefined ? null : (
        <div className="frame-controls" role="toolbar" aria-label={t("shell.frameControls")}>
          <button type="button" className="icon-button" aria-label={t("shell.closeItem", { label: item.label })} title={t("shell.close")} onClick={props.onClose}><i className="fa-solid fa-xmark" aria-hidden="true" /></button>
          <button type="button" className="icon-button" aria-label={t("shell.reloadItem", { label: item.label })} title={t("shell.reload")} onClick={props.onReload}><i className="fa-solid fa-rotate-right" aria-hidden="true" /></button>
          <a className="icon-button" href={item.url} target="_blank" rel="noopener noreferrer" aria-label={t("shell.openItemInNewTab", { label: item.label })} title={t("shell.openInNewTab")}><i className="fa-solid fa-up-right-from-square" aria-hidden="true" /></a>
        </div>
      )}
      <div className="headerbar-spacer" />
      <AccountMenu me={props.me} showSignIn={props.showSignIn} onSignOut={props.onSignOut} />
    </header>
  );
}

/**
 * The menu in the top right: the user's name (or "Guest" when signed out) opening Account, About and Sign out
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
  const { t } = useTranslation();
  const guest = props.me.principal.kind === "guest";
  const name = props.me.principal.kind === "guest" ? t("shell.guest") : props.me.principal.displayName;
  return (
    <div className="account" ref={root}>
      <button type="button" className="account-button" aria-expanded={open} aria-haspopup="menu" onClick={() => { setOpen(!open); }}>
        <i className={`fa-solid ${guest ? "fa-user" : "fa-circle-user"}`} aria-hidden="true" /> {name}
      </button>
      {open ? (
        <div className="account-menu" role="menu" onClick={() => { setOpen(false); }}>
          {guest
            ? (props.showSignIn ? <Link role="menuitem" to="/signin">{t("shell.signIn")}</Link> : null)
            : <Link role="menuitem" to="/account">{t("shell.account")}</Link>}
          <button type="button" role="menuitem" className="link-button" onClick={() => { setAbout(true); }}>{t("shell.about")}</button>
          {guest ? null : <button type="button" role="menuitem" className="link-button" onClick={props.onSignOut}>{t("shell.signOut")}</button>}
        </div>
      ) : null}
      {about ? <AboutDialog onClose={() => { setAbout(false); }} /> : null}
    </div>
  );
}
