/**
 * Purpose: The Groups page's outline view: how groups inherit from each other, as nested lists.
 * Responsibilities: List each group under every group it inherits from (group-outline), with what it grants itself and
 *                   its members, its other parents, and, on a later appearance, where its inheritors are listed;
 *                   fold and unfold what inherits from a group (one at a time, or all); while a group is hovered or
 *                   focused, highlight its other appearances; select a group by its name to keep it, what it
 *                   inherits from and what inherits from it lit and fade the rest (Escape or selecting it again
 *                   clears); open the selected group in the editor (Open, or double-click its name); mark
 *                   Administrators as holding everything; say why Guest isn't listed; when given `editing`, offer
 *                   inheritance changes on the selected place (OutlineEditActions). A selection whose place goes away
 *                   moves to the group's first place (selectedPlace).
 * Public APIs: GroupOutline
 * Dependencies: react, react-i18next, ../../app/types, ./group-outline, ./group-layout (related), ./OutlineEditActions
 * Notes: Without `editing` it's read only. Every change goes through the server, which enforces its checks. Nested lists carry
 *        the structure for screen readers; fold buttons say what they show or hide (aria-expanded). Folding is per
 *        place in the outline, not per group, and isn't remembered between visits.
 */
import { useMemo, useState, type JSX, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { GroupSummary } from "../../app/types.js";
import { related } from "./group-layout.js";
import { outlineGroups, selectedPlace, type OutlineNode } from "./group-outline.js";
import { OutlineEditActions, type OutlineEditing } from "./OutlineEditActions.js";

/** Each place's key (its path from the top) for every place that has something under it. */
function foldablePlaces(nodes: readonly OutlineNode[], path = ""): string[] {
  return nodes.flatMap((entry) => {
    const key = `${path}/${entry.id}`;
    return entry.children.length === 0 ? [] : [key, ...foldablePlaces(entry.children, key)];
  });
}

/** How many times each group appears. */
function appearances(nodes: readonly OutlineNode[], counts = new Map<string, number>()): Map<string, number> {
  for (const entry of nodes) {
    counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1);
    appearances(entry.children, counts);
  }
  return counts;
}

export function GroupOutline(props: { readonly groups: readonly GroupSummary[]; readonly onOpen: (id: string) => void; readonly editing?: OutlineEditing }): JSX.Element {
  const { t } = useTranslation();
  const outlined = useMemo(() => props.groups.filter((group) => group.key !== "guest"), [props.groups]);
  const outline = useMemo(() => outlineGroups(outlined), [outlined]);
  const foldable = useMemo(() => foldablePlaces(outline), [outline]);
  const counts = useMemo(() => appearances(outline), [outline]);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [pointed, setPointed] = useState<string | undefined>(undefined);
  const [selected, setSelected] = useState<string | undefined>(undefined);
  /** The place it was selected at, which shows Open (the group's other places are lit too). */
  const [selectedAt, setSelectedAt] = useState<string | undefined>(undefined);
  const select = (id: string | undefined, at?: string): void => { setSelected(id); setSelectedAt(at); };
  // Where the selection shows now: if its place went away (say the group just got a parent), its first place instead.
  const shownAt = selectedPlace(outline, selected, selectedAt);
  const family = useMemo(() => (selected === undefined ? undefined : related(outlined, selected)), [outlined, selected]);
  const lit = (id: string): boolean => family === undefined || id === selected || family.above.has(id) || family.below.has(id);
  const guest = props.groups.find((group) => group.key === "guest");
  const byId = new Map(outlined.map((group) => [group.id, group]));
  const name = (id: string): string => byId.get(id)?.name ?? "?";
  const toggle = (key: string): void => {
    const next = new Set(folded);
    if (!next.delete(key)) {
      next.add(key);
    }
    setFolded(next);
  };

  const row = (entry: OutlineNode, path: string): JSX.Element | null => {
    const group = byId.get(entry.id);
    if (group === undefined) {
      return null;
    }
    const admin = group.permissions.includes("system.admin");
    const key = `${path}/${entry.id}`;
    const isFolded = folded.has(key);
    const match = pointed === entry.id && (counts.get(entry.id) ?? 0) > 1;
    const isSelected = selected === entry.id;
    return (
      <li key={key}>
        <div className={`outline-row${admin ? " admin" : ""}${match ? " match" : ""}${isSelected ? " selected" : ""}${lit(entry.id) ? "" : " faded"}`}
          onMouseEnter={() => { setPointed(entry.id); }} onMouseLeave={() => { setPointed(undefined); }}
          onFocus={() => { setPointed(entry.id); }} onBlur={() => { setPointed(undefined); }}>
          {entry.children.length === 0 ? <span className="outline-toggle-space" aria-hidden="true" /> : (
            <button type="button" className="outline-toggle" aria-expanded={!isFolded}
              aria-label={t(isFolded ? "settings.groups.outlineExpand" : "settings.groups.outlineCollapse", { name: group.name })}
              onClick={() => { toggle(key); }}>
              <i className={`fa-solid ${isFolded ? "fa-chevron-right" : "fa-chevron-down"}`} aria-hidden="true" />
            </button>
          )}
          <button type="button" className="outline-name" aria-pressed={isSelected}
            onClick={() => { if (shownAt === key) { select(undefined); } else { select(group.id, key); } }} onDoubleClick={() => { props.onOpen(group.id); }}>{group.name}</button>
          <span className="muted">{admin ? t("settings.groups.graphAll") : t("settings.groups.graphCounts", { permissions: group.permissions.length, members: group.members.length })}</span>
          {entry.otherParents.length === 0 ? null : <span className="muted">{t("settings.groups.outlineAlso", { names: entry.otherParents.map(name).join(", ") })}</span>}
          {entry.expandedUnder === undefined ? null : <span className="muted">{t("settings.groups.outlineRepeat", { name: name(entry.expandedUnder) })}</span>}
          {shownAt === key ? <button type="button" className="secondary small" onClick={() => { props.onOpen(group.id); }}>{t("settings.groups.graphOpen", { name: group.name })}</button> : null}
        </div>
        {shownAt === key && props.editing !== undefined
          ? <OutlineEditActions editing={props.editing} group={group} parent={entry.parent === undefined ? undefined : byId.get(entry.parent)} />
          : null}
        {entry.children.length === 0 || isFolded ? null : <ul>{entry.children.map((child) => row(child, key))}</ul>}
      </li>
    );
  };

  if (outlined.length === 0) {
    return <p className="muted">{t("settings.groups.graphEmpty")}</p>;
  }
  return (
    <div className="group-outline" onKeyDown={(event: KeyboardEvent) => { if (event.key === "Escape") { select(undefined); } }}>
      <p className="muted">{t("settings.groups.outlineHelp")}</p>
      {foldable.length === 0 ? null : (
        <div className="row outline-tools">
          <button type="button" className="secondary small" disabled={folded.size === 0} onClick={() => { setFolded(new Set()); }}>{t("settings.groups.outlineExpandAll")}</button>
          <button type="button" className="secondary small" disabled={folded.size === foldable.length} onClick={() => { setFolded(new Set(foldable)); }}>{t("settings.groups.outlineCollapseAll")}</button>
        </div>
      )}
      <ul className="outline-tree" aria-label={t("settings.groups.outlineLabel")}>{outline.map((entry) => row(entry, ""))}</ul>
      {guest === undefined ? null : <p className="muted">{t("settings.groups.graphGuest", { name: guest.name })}</p>}
    </div>
  );
}
