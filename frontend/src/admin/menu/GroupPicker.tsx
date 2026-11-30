/**
 * Purpose: A filterable checkbox list of groups, used for a menu item's allowed and denied groups.
 * Responsibilities: Filter by name, toggle groups, and show what's selected.
 * Public APIs: GroupPicker
 * Dependencies: react, ../../app/types
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { GroupName } from "../../app/types.js";

interface GroupPickerProps {
  readonly label: string;
  readonly groups: readonly GroupName[];
  readonly selected: readonly string[];
  readonly onChange: (selected: string[]) => void;
}

export function GroupPicker(props: GroupPickerProps): JSX.Element {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const shown = props.groups.filter((group) => group.name.toLowerCase().includes(query.trim().toLowerCase()));
  const toggle = (id: string): void => {
    props.onChange(props.selected.includes(id) ? props.selected.filter((entry) => entry !== id) : [...props.selected, id]);
  };
  return (
    <fieldset className="group-picker">
      <legend>{props.label}</legend>
      <input type="text" aria-label={t("settings.menu.filterPicker", { label: props.label })} placeholder={t("settings.groups.filterPlaceholder")} value={query} onChange={(event) => { setQuery(event.target.value); }} />
      <div className="group-picker-list">
        {shown.map((group) => (
          <label key={group.id} className="inline">
            <input type="checkbox" checked={props.selected.includes(group.id)} onChange={() => { toggle(group.id); }} />
            {group.name}{group.key === "guest" ? <span className="muted"> {t("settings.menu.guestNote")}</span> : null}
          </label>
        ))}
        {shown.length === 0 ? <p className="muted">{t("settings.menu.noMatch")}</p> : null}
      </div>
    </fieldset>
  );
}
