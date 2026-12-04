/**
 * Purpose: Who can see a widget, and who may also change data through it: groups and individual people, as one table.
 * Responsibilities: A row per group, and per person added, with a "Sees it" box and, for widgets that can change data, a
 *                   "Can change data" box (ticking it also ticks "Sees it"; unticking "Sees it" clears it and, for a
 *                   person, removes their row), and, for widgets that let people add their own sources, a "Can add own
 *                   sources" box (ticking it also ticks "Sees it"). Guest's write and sources boxes are never available:
 *                   visitors can only look. People are added from a list.
 * Public APIs: WidgetAccessTable, WidgetAccess
 * Dependencies: react, react-i18next, ../../app/types
 * Notes: Unticked groups don't see the widget. Group inheritance counts (a member of a group inheriting a ticked
 *        group sees it too). A person's own access counts like one more group of theirs.
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { GroupName, PersonName } from "../../app/types.js";

export interface WidgetAccess {
  readonly allowGroups: readonly string[];
  readonly writeGroups: readonly string[];
  readonly allowUsers: readonly string[];
  readonly writeUsers: readonly string[];
  /** Who may also add their own sources. */
  readonly sourceGroups: readonly string[];
  readonly sourceUsers: readonly string[];
}

interface Props {
  readonly groups: readonly GroupName[];
  readonly people: readonly PersonName[];
  readonly access: WidgetAccess;
  /** Show the "Can change data" column (the widget has write actions). */
  readonly writes: boolean;
  /** Show the "Can add own sources" column (the manifest lets people add their own). */
  readonly sources: boolean;
  readonly onChange: (access: WidgetAccess) => void;
}

type Kind = "Groups" | "Users";

export function WidgetAccessTable(props: Props): JSX.Element {
  const { t } = useTranslation();
  const { access } = props;
  const allow = (kind: Kind): readonly string[] => access[`allow${kind}`];
  const write = (kind: Kind): readonly string[] => access[`write${kind}`];
  const source = (kind: Kind): readonly string[] => access[`source${kind}`];
  const setSees = (kind: Kind, id: string, on: boolean): void => {
    props.onChange(on
      ? { ...access, [`allow${kind}`]: [...allow(kind), id] }
      : { ...access, [`allow${kind}`]: allow(kind).filter((entry) => entry !== id), [`write${kind}`]: write(kind).filter((entry) => entry !== id), [`source${kind}`]: source(kind).filter((entry) => entry !== id) });
  };
  const setSources = (kind: Kind, id: string, on: boolean): void => {
    props.onChange(on
      ? { ...access, [`allow${kind}`]: allow(kind).includes(id) ? allow(kind) : [...allow(kind), id], [`source${kind}`]: [...source(kind), id] }
      : { ...access, [`source${kind}`]: source(kind).filter((entry) => entry !== id) });
  };
  const setWrites = (kind: Kind, id: string, on: boolean): void => {
    props.onChange(on
      ? { ...access, [`allow${kind}`]: allow(kind).includes(id) ? allow(kind) : [...allow(kind), id], [`write${kind}`]: [...write(kind), id] }
      : { ...access, [`write${kind}`]: write(kind).filter((entry) => entry !== id) });
  };
  const row = (kind: Kind, id: string, name: string, note: string | null, guest: boolean): JSX.Element => (
    <tr key={`${kind}:${id}`}>
      <th scope="row">{name}{note === null ? null : <span className="muted"> {note}</span>}</th>
      <td><input type="checkbox" aria-label={t("settings.widgetEditor.groupSees", { name })} checked={allow(kind).includes(id)} onChange={(event) => { setSees(kind, id, event.target.checked); }} /></td>
      {props.writes ? (
        <td>
          <input type="checkbox" aria-label={t("settings.widgetEditor.groupCanChange", { name })} disabled={guest} title={guest ? t("settings.widgetEditor.visitorsLook") : undefined}
            checked={!guest && write(kind).includes(id)} onChange={(event) => { setWrites(kind, id, event.target.checked); }} />
        </td>
      ) : null}
      {props.sources ? (
        <td>
          <input type="checkbox" aria-label={t("settings.widgetEditor.groupAddsSources", { name })} disabled={guest} title={guest ? t("settings.widgetEditor.visitorsNoSources") : undefined}
            checked={!guest && source(kind).includes(id)} onChange={(event) => { setSources(kind, id, event.target.checked); }} />
        </td>
      ) : null}
    </tr>
  );
  const chosen = props.people.filter((person) => access.allowUsers.includes(person.id));
  const others = props.people.filter((person) => !access.allowUsers.includes(person.id));
  return (
    <div className="table-wrap">
      <table className="access-table" aria-label={t("settings.widgetEditor.accessTable")}>
        <thead>
          <tr>
            <th scope="col">{t("settings.widgetEditor.group")}</th>
            <th scope="col">{t("settings.widgetEditor.sees")}</th>
            {props.writes ? <th scope="col">{t("settings.widgetEditor.canChange")}</th> : null}
            {props.sources ? <th scope="col">{t("settings.widgetEditor.canAddSources")}</th> : null}
          </tr>
        </thead>
        <tbody>
          {props.groups.map((group) => row("Groups", group.id, group.name, group.key === "guest" ? t("settings.widgetEditor.signedOutVisitors") : null, group.key === "guest"))}
          {chosen.map((person) => row("Users", person.id, person.displayName, t("settings.widgetEditor.personNote", { username: person.username }), false))}
        </tbody>
      </table>
      {others.length === 0 ? null : (
        <select aria-label={t("settings.widgetEditor.addPerson")} value="" onChange={(event) => { if (event.target.value !== "") { setSees("Users", event.target.value, true); } }}>
          <option value="">{t("settings.widgetEditor.addPersonPlaceholder")}</option>
          {others.map((person) => <option key={person.id} value={person.id}>{person.displayName} ({person.username})</option>)}
        </select>
      )}
    </div>
  );
}
