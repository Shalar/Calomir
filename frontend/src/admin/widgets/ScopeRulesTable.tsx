/**
 * Purpose: A widget's data filters: for each service (e.g. "Anime Sonarr"), which groups see which of its tags.
 * Responsibilities: Load the scopes a saved widget offers, show one filter per service with a row per group and a
 *                   column per tag (plus "No tag"); add a group to a filter (making sure it can see the widget) and
 *                   remove one.
 * Public APIs: ScopeRulesTable, ScopeRule
 * Dependencies: react, ../../api/http, ./widget-admin-types
 * Notes: Controlled: the widget editor holds the rules and saves them with the widget. A group with no ticks in a
 *        filter sees nothing from that service. The server applies these rules on every read. A service whose tags
 *        couldn't be listed shows its error in its own filter; its rules are left as they are (and the server keeps
 *        them on save), while the server drops rules for tags a service that did answer no longer has.
 */
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, getJson } from "../../api/http.js";
import type { GroupName } from "../../app/types.js";
import type { ScopeSection } from "./widget-admin-types.js";

export interface ScopeRule {
  readonly groupId: string;
  readonly scope: string;
}

interface Props {
  readonly widgetId: string;
  /** Every group (any can be added to a filter). */
  readonly groups: readonly GroupName[];
  readonly rules: readonly ScopeRule[];
  readonly onChange: (rules: ScopeRule[]) => void;
  /** Called when a group is added to a filter, so the editor can make sure it sees the widget. */
  readonly onGroupAdded: (groupId: string) => void;
  /** Changes when the widget is saved, so the tag lists are fetched again. */
  readonly reloadKey: number;
}

export function ScopeRulesTable(props: Props): JSX.Element {
  const { t } = useTranslation();
  /** "No tag" comes from the server in English; it's recognised by its scope. */
  const label = (option: { readonly scope: string; readonly label: string }): string => (option.scope.endsWith(":untagged") ? t("settings.widgetEditor.noTag") : option.label);
  const [options, setOptions] = useState<readonly ScopeSection[] | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  /** Groups added to a filter that have no ticks yet, by service entry. */
  const [added, setAdded] = useState<Readonly<Record<string, readonly string[]>>>({});
  useEffect(() => {
    setOptions(undefined);
    setError(undefined);
    getJson<ScopeSection[]>(`/api/admin/widgets/${props.widgetId}/scopes`).then(setOptions, (caught: unknown) => {
      setOptions([]);
      setError(errorText(caught));
    });
  }, [props.widgetId, props.reloadKey]);

  if (options === undefined) {
    return <p aria-busy="true">{t("settings.widgetEditor.loadingTags")}</p>;
  }
  if (error !== undefined) {
    return <p className="error" role="alert">{error}</p>;
  }
  if (options.length === 0) {
    return <p className="muted">{t("settings.widgetEditor.noFilters")}</p>;
  }

  const has = (groupId: string, scope: string): boolean => props.rules.some((rule) => rule.groupId === groupId && rule.scope === scope);
  const toggle = (groupId: string, scope: string): void => {
    props.onChange(has(groupId, scope)
      ? props.rules.filter((rule) => !(rule.groupId === groupId && rule.scope === scope))
      : [...props.rules, { groupId, scope }]);
  };
  return (
    <>
      {options.map(({ entryId, section, options: scopes, error: failed }) => {
        if (failed !== undefined) {
          return (
            <fieldset key={entryId} className="choice data-filter" aria-label={t("settings.widgetEditor.filterLabel", { section })}>
              <legend>{section}</legend>
              <p className="error" role="alert">{t("settings.widgetEditor.tagsFailed", { section, error: failed })}</p>
              <p className="muted">{t("settings.widgetEditor.tagsFailedHelp")}</p>
            </fieldset>
          );
        }
        const inSection = new Set(scopes.map((option) => option.scope));
        const rowIds = [...new Set([
          ...props.rules.filter((rule) => inSection.has(rule.scope)).map((rule) => rule.groupId),
          ...(added[entryId] ?? []),
        ])];
        const rows = props.groups.filter((group) => rowIds.includes(group.id));
        const addable = props.groups.filter((group) => !rowIds.includes(group.id));
        const remove = (groupId: string): void => {
          props.onChange(props.rules.filter((rule) => !(rule.groupId === groupId && inSection.has(rule.scope))));
          setAdded({ ...added, [entryId]: (added[entryId] ?? []).filter((id) => id !== groupId) });
        };
        return (
          <fieldset key={entryId} className="choice data-filter" aria-label={t("settings.widgetEditor.filterLabel", { section })}>
            <legend>{section}</legend>
            {rows.length === 0 ? <p className="muted">{t("settings.widgetEditor.noGroupSees", { section })}</p> : (
              <div className="table-wrap">
                <table aria-label={t("settings.widgetEditor.tagsLabel", { section })}>
                  <thead>
                    <tr>
                      <th scope="col">{t("settings.widgetEditor.group")}</th>
                      {scopes.map((option) => <th key={option.scope} scope="col">{label(option)}</th>)}
                      <th scope="col"><span className="sr-only">{t("common.remove")}</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((group) => (
                      <tr key={group.id}>
                        <th scope="row">{group.name}</th>
                        {scopes.map((option) => (
                          <td key={option.scope}><input type="checkbox" aria-label={t("settings.widgetEditor.groupSeesTag", { name: group.name, tag: label(option), section })} checked={has(group.id, option.scope)} onChange={() => { toggle(group.id, option.scope); }} /></td>
                        ))}
                        <td><button type="button" className="secondary small" aria-label={t("settings.widgetEditor.removeFromFilter", { name: group.name, section })} onClick={() => { remove(group.id); }}>{t("common.remove")}</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {addable.length === 0 ? null : (
              <div className="row">
                <select aria-label={t("settings.widgetEditor.addToFilter", { section })} value="" onChange={(event) => {
                  const groupId = event.target.value;
                  if (groupId !== "") {
                    setAdded({ ...added, [entryId]: [...(added[entryId] ?? []), groupId] });
                    props.onGroupAdded(groupId);
                  }
                }}>
                  <option value="">{t("settings.widgetEditor.addGroupPlaceholder")}</option>
                  {addable.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
                </select>
              </div>
            )}
          </fieldset>
        );
      })}
    </>
  );
}
