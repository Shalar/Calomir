/**
 * Purpose: A filterable checkbox list of groups and, optionally, people, for who sees something (menu items, widgets).
 * Responsibilities: Filter by name; toggle groups; when people are given, a "People" section lists the selected ones
 *                   and, once something is typed, the people whose name or username matches.
 * Public APIs: GroupPicker
 * Dependencies: react, react-i18next, ../../app/types
 * Notes: People are listed only on a search (plus whoever is selected), so a long user list doesn't swamp the picker.
 *        A person's own rules count like one more group of theirs; the server checks every id.
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { GroupName, PersonName } from "../../app/types.js";

interface GroupPickerProps {
  readonly label: string;
  readonly groups: readonly GroupName[];
  readonly selected: readonly string[];
  readonly onChange: (selected: string[]) => void;
  /** People who can be picked too (leave out for groups only). */
  readonly people?: readonly PersonName[];
  readonly selectedPeople?: readonly string[];
  readonly onPeopleChange?: (selected: string[]) => void;
}

const toggled = (list: readonly string[], id: string): string[] => (list.includes(id) ? list.filter((entry) => entry !== id) : [...list, id]);

export function GroupPicker(props: GroupPickerProps): JSX.Element {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = props.groups.filter((group) => group.name.toLowerCase().includes(needle));
  const chosenPeople = props.selectedPeople ?? [];
  const people = (props.people ?? []).filter((person) => chosenPeople.includes(person.id)
    || (needle !== "" && `${person.displayName} ${person.username}`.toLowerCase().includes(needle)));
  return (
    <fieldset className="group-picker">
      <legend>{props.label}</legend>
      <input type="text" aria-label={t("settings.menu.filterPicker", { label: props.label })}
        placeholder={props.people === undefined ? t("settings.groups.filterPlaceholder") : t("settings.menu.filterPeoplePlaceholder")}
        value={query} onChange={(event) => { setQuery(event.target.value); }} />
      <div className="group-picker-list">
        {shown.map((group) => (
          <label key={group.id} className="inline">
            <input type="checkbox" checked={props.selected.includes(group.id)} onChange={() => { props.onChange(toggled(props.selected, group.id)); }} />
            {group.name}{group.key === "guest" ? <span className="muted"> {t("settings.menu.guestNote")}</span> : null}
          </label>
        ))}
        {shown.length === 0 ? <p className="muted">{t("settings.menu.noMatch")}</p> : null}
        {props.people === undefined ? null : (
          <div className="picker-people" role="group" aria-label={t("settings.menu.people", { label: props.label })}>
            <p className="picker-section muted">{t("settings.menu.peopleHeading")}</p>
            {people.map((person) => (
              <label key={person.id} className="inline">
                <input type="checkbox" checked={chosenPeople.includes(person.id)} onChange={() => { props.onPeopleChange?.(toggled(chosenPeople, person.id)); }} />
                {person.displayName} <span className="muted">{person.username}{person.disabled ? ` · ${t("settings.menu.personDisabled")}` : ""}</span>
              </label>
            ))}
            {people.length === 0 ? <p className="muted">{needle === "" ? t("settings.menu.typeForPeople") : t("settings.menu.noPeopleMatch")}</p> : null}
          </div>
        )}
      </div>
    </fieldset>
  );
}
