/**
 * Purpose: A widget's data filters: for each service (e.g. "Anime Sonarr"), which groups and people see which tags.
 * Responsibilities: Load the scopes a saved widget offers, show one filter per service with a row per group or person
 *                   and a column per tag (plus "No tag"); add a group or person to a filter (making sure they can see
 *                   the widget) and remove one.
 * Public APIs: ScopeRulesTable, ScopeRule, RuleTarget
 * Dependencies: react, ../../api/http, ../../app/types, ./widget-admin-types
 * Notes: Controlled: the widget editor holds the rules and saves them with the widget. A group with no ticks in a
 *        filter sees nothing from that service. The server applies these rules on every read. A service whose tags
 *        couldn't be listed shows its error in its own filter; its rules are left as they are (and the server keeps
 *        them on save), while the server drops rules for tags a service that did answer no longer has.
 */
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, getJson } from "../../api/http.js";
import type { GroupName, PersonName } from "../../app/types.js";
import type { ScopeRuleTarget, ScopeSection } from "./widget-admin-types.js";

export type ScopeRule = ScopeRuleTarget;

/** Who a filter row is for: a group or a single person. */
export type RuleTarget = { readonly groupId: string } | { readonly userId: string };

/** "g:<id>" for a group, "u:<id>" for a person: one key space for rows. */
const keyOf = (target: { readonly groupId?: string | undefined; readonly userId?: string | undefined }): string =>
  target.groupId !== undefined ? `g:${target.groupId}` : `u:${target.userId ?? ""}`;
const ruleFor = (key: string, scope: string): ScopeRule => (key.startsWith("g:") ? { groupId: key.slice(2), scope } : { userId: key.slice(2), scope });

interface Props {
  readonly widgetId: string;
  /** Every group (any can be added to a filter). */
  readonly groups: readonly GroupName[];
  /** People who can be given their own filter. */
  readonly people: readonly PersonName[];
  readonly rules: readonly ScopeRule[];
  readonly onChange: (rules: ScopeRule[]) => void;
  /** Called when a group or person is added to a filter, so the editor can make sure they see the widget. */
  readonly onTargetAdded: (target: RuleTarget) => void;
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

  const has = (key: string, scope: string): boolean => props.rules.some((rule) => keyOf(rule) === key && rule.scope === scope);
  const toggle = (key: string, scope: string): void => {
    props.onChange(has(key, scope)
      ? props.rules.filter((rule) => !(keyOf(rule) === key && rule.scope === scope))
      : [...props.rules, ruleFor(key, scope)]);
  };
  const targets = [
    ...props.groups.map((group) => ({ key: `g:${group.id}`, name: group.name })),
    ...props.people.map((person) => ({ key: `u:${person.id}`, name: t("settings.widgetEditor.personRow", { name: person.displayName, username: person.username }) })),
  ];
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
        const rowKeys = [...new Set([
          ...props.rules.filter((rule) => inSection.has(rule.scope)).map(keyOf),
          ...(added[entryId] ?? []),
        ])];
        const rows = targets.filter((target) => rowKeys.includes(target.key));
        const addable = targets.filter((target) => !rowKeys.includes(target.key));
        const remove = (key: string): void => {
          props.onChange(props.rules.filter((rule) => !(keyOf(rule) === key && inSection.has(rule.scope))));
          setAdded({ ...added, [entryId]: (added[entryId] ?? []).filter((id) => id !== key) });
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
                    {rows.map((target) => (
                      <tr key={target.key}>
                        <th scope="row">{target.name}</th>
                        {scopes.map((option) => (
                          <td key={option.scope}><input type="checkbox" aria-label={t("settings.widgetEditor.groupSeesTag", { name: target.name, tag: label(option), section })} checked={has(target.key, option.scope)} onChange={() => { toggle(target.key, option.scope); }} /></td>
                        ))}
                        <td><button type="button" className="secondary small" aria-label={t("settings.widgetEditor.removeFromFilter", { name: target.name, section })} onClick={() => { remove(target.key); }}>{t("common.remove")}</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {addable.length === 0 ? null : (
              <div className="row">
                <select aria-label={t("settings.widgetEditor.addToFilter", { section })} value="" onChange={(event) => {
                  const key = event.target.value;
                  if (key !== "") {
                    setAdded({ ...added, [entryId]: [...(added[entryId] ?? []), key] });
                    props.onTargetAdded(key.startsWith("g:") ? { groupId: key.slice(2) } : { userId: key.slice(2) });
                  }
                }}>
                  <option value="">{t("settings.widgetEditor.addGroupPlaceholder")}</option>
                  <optgroup label={t("settings.widgetEditor.groupsHeading")}>
                    {addable.filter((target) => target.key.startsWith("g:")).map((target) => <option key={target.key} value={target.key}>{target.name}</option>)}
                  </optgroup>
                  <optgroup label={t("settings.menu.peopleHeading")}>
                    {addable.filter((target) => target.key.startsWith("u:")).map((target) => <option key={target.key} value={target.key}>{target.name}</option>)}
                  </optgroup>
                </select>
              </div>
            )}
          </fieldset>
        );
      })}
    </>
  );
}
