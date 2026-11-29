/**
 * Purpose: The left navigation menu.
 * Responsibilities: A narrow strip of glyphs that widens on hover or when pinned (pin state remembered);
 *                   pinned shell links (Home or Sign in, Settings) on top; then the user's menu with folders
 *                   that open and close (remembered per folder). Marks the active entry and open frames.
 * Public APIs: Sidebar, ShellLink
 * Dependencies: react, react-router, ../app/types, ./EntryGlyph
 * Notes: Items set to open in a new tab are plain links with target=_blank; frame items route to /app/:id.
 */
import { useEffect, useState, type JSX } from "react";
import { Link } from "react-router";
import type { MenuFolderView, MenuItemView, UserMenu } from "../app/types.js";
import { EntryGlyph } from "./EntryGlyph.js";

export interface ShellLink {
  readonly key: string;
  readonly label: string;
  readonly to: string;
  /** Icon resolver string, e.g. "fa-house". */
  readonly icon: string;
}

interface SidebarProps {
  readonly menu: UserMenu | undefined;
  readonly links: readonly ShellLink[];
  /** "item:<id>" for a frame, or a shell link key. */
  readonly activeKey: string;
  readonly openIds: readonly string[];
}

function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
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
  const [pinned, setPinned] = useState(() => readFlag("calomir.navPinned"));
  const [hovered, setHovered] = useState(false);
  const [folders, setFolders] = useState<Record<string, boolean>>(readFolders);
  const expanded = pinned || hovered;

  useEffect(() => { save("calomir.navPinned", pinned ? "1" : "0"); }, [pinned]);
  useEffect(() => { save("calomir.openFolders", JSON.stringify(folders)); }, [folders]);

  const toggleFolder = (id: string): void => {
    setFolders((current) => ({ ...current, [id]: !(current[id] ?? false) }));
  };

  return (
    <nav className={`sidebar${expanded ? " expanded" : ""}`} aria-label="Navigation"
      onMouseEnter={() => { setHovered(true); }} onMouseLeave={() => { setHovered(false); }}>
      <div className="sidebar-head">
        <button type="button" className={`hamburger${pinned ? " pinned" : ""}`} aria-pressed={pinned}
          aria-label={pinned ? "Unpin navigation" : "Pin navigation"} onClick={() => { setPinned(!pinned); }}>
          <span /><span /><span />
        </button>
        {expanded ? <span className="sidebar-title">Navigation</span> : null}
      </div>
      <div className="sidebar-scroll">
        <ul className="nav-list">
          {props.links.map((link) => (
            <li key={link.key}>
              <Link to={link.to} className={`nav-entry${props.activeKey === link.key ? " active" : ""}`} title={link.label}
                aria-current={props.activeKey === link.key ? "page" : undefined}>
                <EntryGlyph label={link.label} icon={link.icon} />
                <span className="nav-label">{link.label}</span>
              </Link>
            </li>
          ))}
        </ul>
        <div className="nav-separator" />
        {props.menu?.entries.length === 0 ? (
          expanded ? <p className="nav-empty muted">Nothing here yet. Items appear when an admin allows them for your groups.</p> : null
        ) : (
          <ul className="nav-list" aria-label="Menu">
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
  const active = props.activeKey === `item:${item.id}`;
  const open = !active && props.openIds.includes(item.id);
  const className = `nav-entry${props.nested ? " nested" : ""}${active ? " active" : ""}${open ? " open-frame" : ""}`;
  const body = (
    <>
      <EntryGlyph label={item.label} icon={item.icon} url={item.url} />
      <span className="nav-label">{item.label}</span>
    </>
  );
  if (item.openMode === "tab") {
    return <a href={item.url} target="_blank" rel="noopener noreferrer" className={className} title={`${item.label} (opens in a new tab)`}>{body}</a>;
  }
  return <Link to={`/app/${item.id}`} className={className} title={item.label} aria-current={active ? "page" : undefined}>{body}</Link>;
}
