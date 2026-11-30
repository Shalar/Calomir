/**
 * Purpose: The inheritance section of a group.
 * Responsibilities: Show and edit the groups this one inherits from (its parents), and list the groups that
 *                   inherit from it, so both directions of the graph are visible in one place.
 * Public APIs: GroupInheritance
 * Dependencies: react, ../../app/types, ./group-data
 * Notes: The server refuses cycles and anything touching Guest; its message is shown as it comes back.
 *        Choices that would obviously form a cycle are left out of the picker.
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { GroupSummary } from "../../app/types.js";
import { ancestorsOf, carriedBy, groupName, inheritorsOf, viewerHolds, type GroupsData } from "./group-data.js";

interface Props {
  readonly data: GroupsData;
  readonly group: GroupSummary;
  readonly held: readonly string[];
  readonly onAddParent: (parentId: string) => void;
  readonly onRemoveParent: (parentId: string) => void;
  readonly onSelect: (id: string) => void;
}

export function GroupInheritance(props: Props): JSX.Element {
  const { t } = useTranslation();
  const { data, group } = props;
  const [parent, setParent] = useState("");
  // A group can't inherit from itself, from Guest, or from anything that already inherits from it.
  const descendants = new Set(data.groups.filter((candidate) => ancestorsOf(data, candidate.id).includes(group.id)).map((candidate) => candidate.id));
  // Nor from a group carrying permissions the viewer doesn't hold (that would hand them out).
  const choices = data.groups.filter((candidate) => candidate.id !== group.id && candidate.key !== "guest" && !group.parents.includes(candidate.id)
    && !descendants.has(candidate.id) && viewerHolds(props.held, carriedBy(data, candidate.id)));
  const children = inheritorsOf(data, group.id);
  return (
    <section className="card wide" aria-label={t("settings.groups.inheritance")}>
      <h2>{t("settings.groups.inheritance")}</h2>
      <div className="inheritance">
        <div>
          <h3>{t("settings.groups.inheritsFrom")}</h3>
          {group.parents.length === 0 ? <p className="muted">{t("settings.groups.inheritsNothing")}</p> : (
            <ul className="chips">
              {group.parents.map((id) => (
                <li key={id}>
                  <button type="button" className="link" onClick={() => { props.onSelect(id); }}>{groupName(data, id)}</button>
                  <button type="button" className="link" aria-label={t("settings.groups.stopInheriting", { name: groupName(data, id) })} onClick={() => { props.onRemoveParent(id); }}>×</button>
                </li>
              ))}
            </ul>
          )}
          <div className="row">
            <select aria-label={t("settings.groups.addParent", { name: group.name })} value={parent} onChange={(event) => { setParent(event.target.value); }}>
              <option value="">{t("settings.groups.inheritFromPlaceholder")}</option>
              {choices.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>
            <button type="button" className="secondary" disabled={parent === ""} onClick={() => { props.onAddParent(parent); setParent(""); }}>{t("common.add")}</button>
          </div>
        </div>
        <div>
          <h3>{t("settings.groups.inheritedBy")}</h3>
          {children.length === 0 ? <p className="muted">{t("settings.groups.inheritedByNone")}</p> : (
            <ul className="chips">
              {children.map((child) => <li key={child.id}><button type="button" className="link" onClick={() => { props.onSelect(child.id); }}>{child.name}</button></li>)}
            </ul>
          )}
          <p className="muted">{t("settings.groups.inheritedByHelp")}</p>
        </div>
      </div>
    </section>
  );
}
