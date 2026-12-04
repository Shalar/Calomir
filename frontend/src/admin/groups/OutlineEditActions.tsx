/**
 * Purpose: Inheritance editing on the selected place of the groups outline (a prototype, to judge how it looks).
 * Responsibilities: Offer "Add a group under <group>" (a picker of groups that may inherit from it) and, below the
 *                   top level, "Stop inheriting from <parent>"; show the server's refusal next to the row.
 * Public APIs: OutlineEditActions, OutlineEditing
 * Dependencies: react, react-i18next, ../../app/types, ./group-data
 * Notes: The picker leaves out what the server would refuse anyway: the group itself, Guest, groups already under it,
 *        and groups it inherits from (a loop). Below Full administrator nothing can be added under a group carrying
 *        permissions the viewer doesn't hold, as in the group editor. The server checks every change.
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { GroupSummary } from "../../app/types.js";
import { ancestorsOf, carriedBy, viewerHolds, type GroupsData } from "./group-data.js";

/** What the outline needs to edit inheritance. Each change resolves to an error message, or undefined. */
export interface OutlineEditing {
  readonly data: GroupsData;
  /** The viewer's own permissions. */
  readonly held: readonly string[];
  readonly onAdd: (childId: string, parentId: string) => Promise<string | undefined>;
  readonly onRemove: (childId: string, parentId: string) => Promise<string | undefined>;
}

export function OutlineEditActions(props: { readonly editing: OutlineEditing; readonly group: GroupSummary; readonly parent: GroupSummary | undefined }): JSX.Element {
  const { t } = useTranslation();
  const { data, held } = props.editing;
  const { group, parent } = props;
  const [picking, setPicking] = useState(false);
  const [child, setChild] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  const above = new Set(ancestorsOf(data, group.id));
  const choices = viewerHolds(held, carriedBy(data, group.id))
    ? data.groups.filter((candidate) => candidate.id !== group.id && candidate.key !== "guest" && !candidate.parents.includes(group.id) && !above.has(candidate.id))
    : [];
  const run = async (work: Promise<string | undefined>): Promise<void> => {
    const failed = await work;
    setError(failed);
    if (failed === undefined) {
      setPicking(false);
      setChild("");
    }
  };
  return (
    <div className="outline-edit">
      {picking ? (
        <div className="row">
          <select aria-label={t("settings.groups.outlinePickChild", { name: group.name })} value={child} onChange={(event) => { setChild(event.target.value); }}>
            <option value="">{t("settings.groups.outlinePickPlaceholder")}</option>
            {choices.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
          <button type="button" className="small" disabled={child === ""} onClick={() => { void run(props.editing.onAdd(child, group.id)); }}>{t("common.add")}</button>
          <button type="button" className="secondary small" onClick={() => { setPicking(false); setChild(""); setError(undefined); }}>{t("common.cancel")}</button>
        </div>
      ) : (
        <div className="row">
          {choices.length === 0 ? null : <button type="button" className="secondary small" onClick={() => { setPicking(true); }}>{t("settings.groups.outlineAddUnder", { name: group.name })}</button>}
          {parent === undefined ? null : (
            <button type="button" className="secondary small" aria-label={t("settings.groups.outlineStopOne", { name: group.name, parent: parent.name })}
              onClick={() => { void run(props.editing.onRemove(group.id, parent.id)); }}>{t("settings.groups.stopInheriting", { name: parent.name })}</button>
          )}
        </div>
      )}
      {error === undefined ? null : <p className="error" role="alert">{error}</p>}
    </div>
  );
}
