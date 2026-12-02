/**
 * Purpose: The Groups page's graph view: how groups inherit from each other, as a layered picture.
 * Responsibilities: Draw each group once (name, permissions it grants itself, members), with lines from each group up
 *                   to what it inherits from; selecting a group highlights everything it inherits from and everything
 *                   that inherits from it, and fades the rest; open a group in the editor; keyboard navigation (arrows
 *                   move along lines and within a layer, Enter opens); Administrators marked as holding everything;
 *                   Guest shown apart.
 * Public APIs: GroupGraph
 * Dependencies: react, react-i18next, ../../app/types, ./group-layout
 * Notes: Read only: inheritance is edited in the group editor, whose checks the server enforces. The list stays the
 *        text equivalent; each box names its parents and children for screen readers. Motion respects
 *        prefers-reduced-motion (styles.css). Uses the theme's colours, so it reads in every theme and mode.
 */
import { useMemo, useRef, useState, type JSX, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { GroupSummary } from "../../app/types.js";
import { layoutGroups, related } from "./group-layout.js";

const BOX_W = 176;
const BOX_H = 58;
const GAP_X = 28;
const GAP_Y = 64;
const PAD = 16;

export function GroupGraph(props: { readonly groups: readonly GroupSummary[]; readonly onOpen: (id: string) => void }): JSX.Element {
  const { t } = useTranslation();
  const graphGroups = useMemo(() => props.groups.filter((group) => group.key !== "guest"), [props.groups]);
  const guest = props.groups.find((group) => group.key === "guest");
  const layout = useMemo(() => layoutGroups(graphGroups), [graphGroups]);
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const boxes = useRef(new Map<string, SVGGElement>());
  const widest = Math.max(1, ...layout.layers.map((layer) => layer.length));
  const width = PAD * 2 + widest * BOX_W + (widest - 1) * GAP_X;
  const height = PAD * 2 + layout.layers.length * BOX_H + Math.max(0, layout.layers.length - 1) * GAP_Y;
  const at = (id: string): { x: number; y: number } => {
    const place = layout.position.get(id) ?? { layer: 0, index: 0 };
    const count = layout.layers[place.layer]?.length ?? 1;
    const offset = (width - (count * BOX_W + (count - 1) * GAP_X)) / 2;
    return { x: offset + place.index * (BOX_W + GAP_X), y: PAD + place.layer * (BOX_H + GAP_Y) };
  };
  const byId = new Map(graphGroups.map((group) => [group.id, group]));
  const name = (id: string): string => byId.get(id)?.name ?? "?";
  const highlight = selected === undefined ? undefined : related(graphGroups, selected);
  const lit = (id: string): boolean => highlight === undefined || id === selected || highlight.above.has(id) || highlight.below.has(id);
  const childrenOf = (id: string): string[] => graphGroups.filter((group) => group.parents.includes(id)).map((group) => group.id);
  const focus = (id: string | undefined): void => {
    if (id !== undefined) {
      setSelected(id);
      boxes.current.get(id)?.focus();
    }
  };
  const onKey = (event: KeyboardEvent, id: string): void => {
    const place = layout.position.get(id);
    if (place === undefined) {
      return;
    }
    const layer = layout.layers[place.layer] ?? [];
    const moves: Record<string, () => string | undefined> = {
      ArrowUp: () => byId.get(id)?.parents[0],
      ArrowDown: () => childrenOf(id)[0],
      ArrowLeft: () => layer[place.index - 1],
      ArrowRight: () => layer[place.index + 1],
    };
    const move = moves[event.key];
    if (move !== undefined) {
      event.preventDefault();
      focus(move());
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      props.onOpen(id);
    } else if (event.key === "Escape") {
      setSelected(undefined);
    }
  };
  if (graphGroups.length === 0) {
    return <p className="muted">{t("settings.groups.graphEmpty")}</p>;
  }
  return (
    <div className="group-graph">
      <p className="muted">{t("settings.groups.graphHelp")}</p>
      <div className="group-graph-scroll">
        <svg width={width} height={height} viewBox={`0 0 ${String(width)} ${String(height)}`} role="group" aria-label={t("settings.groups.graphLabel")}>
          {graphGroups.flatMap((group) => group.parents.filter((parent) => byId.has(parent)).map((parent) => {
            const from = at(group.id);
            const to = at(parent);
            const x1 = from.x + BOX_W / 2;
            const y1 = from.y;
            const x2 = to.x + BOX_W / 2;
            const y2 = to.y + BOX_H;
            const mid = (y1 + y2) / 2;
            const on = lit(group.id) && lit(parent);
            return <path key={`${group.id}>${parent}`} className={`graph-edge${on ? "" : " faded"}${selected !== undefined && on ? " lit" : ""}`}
              d={`M ${String(x1)} ${String(y1)} C ${String(x1)} ${String(mid)}, ${String(x2)} ${String(mid)}, ${String(x2)} ${String(y2)}`} />;
          }))}
          {graphGroups.map((group) => {
            const { x, y } = at(group.id);
            const parents = group.parents.map(name);
            const children = childrenOf(group.id).map(name);
            const admin = group.permissions.includes("system.admin");
            const summary = admin ? t("settings.groups.graphAll") : t("settings.groups.graphCounts", { permissions: group.permissions.length, members: group.members.length });
            return (
              <g key={group.id} ref={(element) => { if (element === null) { boxes.current.delete(group.id); } else { boxes.current.set(group.id, element); } }}
                className={`graph-node${lit(group.id) ? "" : " faded"}${group.id === selected ? " selected" : ""}${admin ? " admin" : ""}`}
                transform={`translate(${String(x)} ${String(y)})`} tabIndex={0} role="button"
                aria-label={t("settings.groups.graphNode", { name: group.name, summary, parents: parents.length === 0 ? t("settings.groups.graphNothing") : parents.join(", "), children: children.length === 0 ? t("settings.groups.graphNobody") : children.join(", ") })}
                onClick={() => { setSelected(group.id); }}
                onDoubleClick={() => { props.onOpen(group.id); }}
                onFocus={() => { setSelected(group.id); }} onKeyDown={(event) => { onKey(event, group.id); }}>
                <rect width={BOX_W} height={BOX_H} rx={8} />
                <text x={12} y={23} className="graph-name">{group.name.length > 20 ? `${group.name.slice(0, 19)}…` : group.name}</text>
                <text x={12} y={43} className="graph-meta">{summary}</text>
              </g>
            );
          })}
        </svg>
      </div>
      {selected === undefined ? null : (
        <p className="row">
          <button type="button" className="secondary" onClick={() => { props.onOpen(selected); }}>{t("settings.groups.graphOpen", { name: name(selected) })}</button>
        </p>
      )}
      {guest === undefined ? null : <p className="muted">{t("settings.groups.graphGuest", { name: guest.name })}</p>}
    </div>
  );
}
