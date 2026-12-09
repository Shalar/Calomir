/**
 * Purpose: The left navigation menu.
 * Responsibilities: A narrow strip of glyphs that widens over the page on hover (devices with a real pointer
 *                   only) or beside it when pinned (the pin state lives in AppShell); a drawer on phone widths;
 *                   pinned shell links (Home or Sign in, Settings) on top; then the user's menu with folders
 *                   that open and close (remembered per folder). Marks the active entry, open frames and a loaded Settings. The
 *                   drawer has its own close button where the header's menu button is, since it covers the header,
 *                   and takes focus when it opens.
 * Public APIs: Sidebar, ShellLink
 * Dependencies: react, react-router, ../app/types, ./EntryGlyph
 * Notes: Items set to open in a new tab are plain links with target=_blank; frame items route to /app/:id.
 */
import { useEffect, useRef, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { MenuFolderView, MenuItemView, UserMenu } from "../app/types.js";
import { EntryGlyph } from "./EntryGlyph.js";
import { HOVER_QUERY, NARROW_QUERY, useMediaQuery } from "./use-media-query.js";

export interface ShellLink {
  readonly key: string;
  readonly label: string;
  readonly to: string;
  /** Icon resolver string, e.g. "fa-house". */
  readonly icon: string;
  /** Still loaded while something else is shown (Settings), marked like an open app. */
  readonly loaded?: boolean;
}

interface SidebarProps {
  readonly menu: UserMenu | undefined;
  /** Pinned open: the header and canvas make room. Otherwise hovering overlays them. */
  readonly pinned: boolean;
  readonly onPinnedChange: (pinned: boolean) => void;
  /** Phone widths: the drawer is showing. */
  readonly drawerOpen: boolean;
  /** Phone widths: closes the drawer (its own close button). */
  readonly onCloseDrawer: () => void;
  readonly links: readonly ShellLink[];
  /** "item:<id>" for a frame, or a shell link key. */
  readonly activeKey: string;
  readonly openIds: readonly string[];
  /** Whether each app answers, shown as a badge on its icon (only given when badges are on). */
  readonly statuses?: Readonly<Record<string, "up" | "down">>;
}

function readFolders(): Record<string, boolean> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem("calomir.openFolders") ?? "{}");
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function save(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Not remembered when storage is unavailable.
  }
}

export function Sidebar(props: SidebarProps): JSX.Element {
  const { t } = useTranslation();
  const { pinned } = props;
  const narrow = useMediaQuery(NARROW_QUERY);
  const canHover = useMediaQuery(HOVER_QUERY);
  const [hovered, setHovered] = useState(false);
  // Set when an entry is chosen from the hover overlay; cleared when the pointer leaves the sidebar.
  const [folded, setFolded] = useState(false);
  const [folders, setFolders] = useState<Record<string, boolean>>(readFolders);
  const closeButton = useRef<HTMLButtonElement>(null);
  // On phones the drawer always shows labels; elsewhere pinning or hovering (with a real pointer) widens it.
  const overlaying = !narrow && !pinned && hovered && !folded && canHover;
  const expanded = narrow || pinned || overlaying;

  useEffect(() => { save("calomir.openFolders", JSON.stringify(folders)); }, [folders]);
  // An opened drawer takes focus, so keyboard and screen reader users land in it.
  useEffect(() => {
    if (narrow && props.drawerOpen) {
      closeButton.current?.focus();
    }
  }, [narrow, props.drawerOpen]);

  const toggleFolder = (id: string): void => {
    setFolders((current) => ({ ...current, [id]: !(current[id] ?? false) }));
  };

  return (
    <nav className={`sidebar${expanded ? " expanded" : ""}${overlaying ? " overlaying" : ""}${props.drawerOpen ? " open" : ""}`} aria-label={t("shell.navigation")}
      inert={narrow && !props.drawerOpen} onMouseEnter={() => { setHovered(true); }} onMouseLeave={() => { setHovered(false); setFolded(false); }}
      // Choosing an entry folds the hover overlay away until the pointer leaves, so it doesn't cover what just opened.
      onClick={(event) => { if (!pinned && !narrow && (event.target as Element).closest("a") !== null) { setFolded(true); } }}>
      <div className="sidebar-head">
        {narrow ? (
          <button type="button" ref={closeButton} className="icon-button drawer-close" aria-label={t("shell.closeNavigation")}
            onClick={props.onCloseDrawer}>
            <i className="fa-solid fa-xmark" aria-hidden="true" />
          </button>
        ) : (
          <button type="button" className={`hamburger${pinned ? " pinned" : ""}`} aria-pressed={pinned}
            aria-label={pinned ? t("shell.unpinNavigation") : t("shell.pinNavigation")} onClick={() => { props.onPinnedChange(!pinned); }}>
            <span /><span /><span />
          </button>
        )}
        {expanded ? <span className="sidebar-title">{t("shell.navigation")}</span> : null}
      </div>
      <div className="sidebar-scroll">
        <ul className="nav-list">
          {props.links.map((link) => (
            <li key={link.key}>
              <Link to={link.to} className={`nav-entry${props.activeKey === link.key ? " active" : link.loaded === true ? " open-frame" : ""}`} title={link.label}
                aria-current={props.activeKey === link.key ? "page" : undefined}>
                <EntryGlyph label={link.label} icon={link.icon} />
                <span className="nav-label">{link.label}</span>
              </Link>
            </li>
          ))}
        </ul>
        <div className="nav-separator" />
        {props.menu?.entries.length === 0 ? (
          expanded ? <p className="nav-empty muted">{t("shell.menuEmpty")}</p> : null
        ) : (
          <ul className="nav-list" aria-label={t("shell.menu")}>
            {(props.menu?.entries ?? []).map((entry) => (
              <li key={entry.id}>
                {entry.kind === "folder"
                  ? <Folder folder={entry} open={folders[entry.id] ?? false} onToggle={() => { toggleFolder(entry.id); }} {...props} />
                  : <Item item={entry} nested={false} {...props} />}
              </li>
            ))}
          </ul>
        )}
      </div>
    </nav>
  );
}

function Folder(props: SidebarProps & { readonly folder: MenuFolderView; readonly open: boolean; readonly onToggle: () => void }): JSX.Element {
  const { folder } = props;
  return (
    <div className={`nav-folder${props.open ? " open" : ""}`}>
      <button type="button" className="nav-entry folder-toggle" aria-expanded={props.open} title={folder.label} onClick={props.onToggle}>
        <EntryGlyph label={folder.label} icon={folder.icon} />
        <span className="nav-label">{folder.label}</span>
        <span className="caret" aria-hidden="true">{props.open ? "▾" : "▸"}</span>
      </button>
      {props.open ? (
        <ul className="nav-list nested" aria-label={folder.label}>
          {folder.items.map((item) => <li key={item.id}><Item item={item} nested {...props} /></li>)}
        </ul>
      ) : null}
    </div>
  );
}

function Item(props: SidebarProps & { readonly item: MenuItemView; readonly nested: boolean }): JSX.Element {
  const { item } = props;
  const { t } = useTranslation();
  const active = props.activeKey === `item:${item.id}`;
  const open = !active && props.openIds.includes(item.id);
  const status = props.statuses?.[item.id];
  const className = `nav-entry${props.nested ? " nested" : ""}${active ? " active" : ""}${open ? " open-frame" : ""}`;
  const body = (
    <>
      <span className="nav-glyph">
        <EntryGlyph label={item.label} icon={item.icon} url={item.url} />
        {status === undefined ? null : <span className={`app-status ${status}`} aria-hidden="true"><i className={`fa-solid ${status === "up" ? "fa-check" : "fa-xmark"}`} /></span>}
      </span>
      <span className="nav-label">{item.label}{status === undefined ? null : <span className="sr-only"> {t(status === "up" ? "shell.appUp" : "shell.appDown")}</span>}</span>
    </>
  );
  if (item.openMode === "tab") {
    return <a href={item.url} target="_blank" rel="noopener noreferrer" className={className} title={t("shell.opensInNewTab", { label: item.label })}>{body}</a>;
  }
  return <Link to={`/app/${item.id}`} className={className} title={item.label} aria-current={active ? "page" : undefined}>{body}</Link>;
}
