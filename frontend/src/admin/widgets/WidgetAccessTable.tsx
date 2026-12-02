/**
 * Purpose: Who can see a widget, and who may also change data through it, as one table of groups.
 * Responsibilities: A row per group with a "Sees it" box and, for widgets that can change data, a "Can change data"
 *                   box (ticking it also ticks "Sees it"; unticking "Sees it" clears it). Guest's write box is never
 *                   available: visitors can only look.
 * Public APIs: WidgetAccessTable, WidgetAccess
 * Dependencies: react, ../../app/types
 * Notes: Unticked groups don't see the widget. Group inheritance counts (a member of a group inheriting a ticked
 *        group sees it too).
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { GroupName } from "../../app/types.js";

export interface WidgetAccess {
  readonly allowGroups: readonly string[];
  readonly writeGroups: readonly string[];
}

interface Props {
  readonly groups: readonly GroupName[];
  readonly access: WidgetAccess;
  /** Show the "Can change data" column (the widget has write actions). */
  readonly writes: boolean;
  readonly onChange: (access: WidgetAccess) => void;
}

export function WidgetAccessTable(props: Props): JSX.Element {
  const { t } = useTranslation();
  const { access } = props;
  const sees = (id: string): boolean => access.allowGroups.includes(id);
  const writes = (id: string): boolean => access.writeGroups.includes(id);
  const setSees = (id: string, on: boolean): void => {
    props.onChange(on
      ? { ...access, allowGroups: [...access.allowGroups, id] }
      : { allowGroups: access.allowGroups.filter((group) => group !== id), writeGroups: access.writeGroups.filter((group) => group !== id) });
  };
  const setWrites = (id: string, on: boolean): void => {
    props.onChange(on
      ? { allowGroups: sees(id) ? access.allowGroups : [...access.allowGroups, id], writeGroups: [...access.writeGroups, id] }
      : { ...access, writeGroups: access.writeGroups.filter((group) => group !== id) });
  };
  return (
    <div className="table-wrap">
      <table className="access-table" aria-label={t("settings.widgetEditor.accessTable")}>
        <thead>
          <tr>
            <th scope="col">{t("settings.widgetEditor.group")}</th>
            <th scope="col">{t("settings.widgetEditor.sees")}</th>
            {props.writes ? <th scope="col">{t("settings.widgetEditor.canChange")}</th> : null}
          </tr>
        </thead>
        <tbody>
          {props.groups.map((group) => {
            const guest = group.key === "guest";
            return (
              <tr key={group.id}>
                <th scope="row">{group.name}{guest ? <span className="muted"> {t("settings.widgetEditor.signedOutVisitors")}</span> : null}</th>
                <td><input type="checkbox" aria-label={t("settings.widgetEditor.groupSees", { name: group.name })} checked={sees(group.id)} onChange={(event) => { setSees(group.id, event.target.checked); }} /></td>
                {props.writes ? (
                  <td>
                    <input type="checkbox" aria-label={t("settings.widgetEditor.groupCanChange", { name: group.name })} disabled={guest} title={guest ? t("settings.widgetEditor.visitorsLook") : undefined}
                      checked={!guest && writes(group.id)} onChange={(event) => { setWrites(group.id, event.target.checked); }} />
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
