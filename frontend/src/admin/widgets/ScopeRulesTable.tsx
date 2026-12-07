/**
 * Purpose: A widget's data filters: for each service (e.g. "Anime Sonarr"), which groups and people see which items.
 * Responsibilities: Load the choices a saved widget's filters offer, show one box per service with a table per filter
 *                   (tags, categories…): a row per group or person, a column per choice ("All", "None", then the
 *                   values); for a service with people, a table of people views (one per row) and its linked
 *                   accounts; add a group or person to a service (making sure they can see the widget) and remove one.
 * Public APIs: ScopeRulesTable, ScopeRule, RuleTarget
 * Dependencies: react, ../../api/http, ../../app/types, ./LinkedAccountsEditor, ./widget-admin-types
 * Notes: Controlled: the widget editor holds the rules and saves them with the widget. A group with no ticks in one
 *        of a service's filters sees nothing that filter applies to. The server applies these rules on every read. A
 *        filter whose choices couldn't be listed shows its error; its rules are left as they are (and the server keeps
 *        them on save), while the server drops rules for choices a service that did answer no longer offers.
 */
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, getJson } from "../../api/http.js";
import type { GroupName, PersonName } from "../../app/types.js";
import { LinkedAccountsEditor } from "./LinkedAccountsEditor.js";
import type { ScopeOption, ScopeRuleTarget, ScopeSection } from "./widget-admin-types.js";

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

interface PeopleViewsProps {
  readonly filter: ScopeSection;
  readonly rows: readonly { readonly key: string; readonly name: string }[];
  readonly rules: readonly ScopeRule[];
  readonly named: string;
  readonly onChange: (rules: ScopeRule[]) => void;
}

/** One view per group or person: "Anonymous" (also when nothing is chosen), "Self and anonymous", "Everything". */
function PeopleViews(props: PeopleViewsProps): JSX.Element {
  const { t } = useTranslation();
  const viewLabel = (option: ScopeOption): string => (option.label === "everyone" ? t("settings.widgetEditor.peopleViews.everyone")
    : option.label === "self" ? t("settings.widgetEditor.peopleViews.self") : t("settings.widgetEditor.peopleViews.anonymous"));
  const chosen = (key: string): string => props.rules.find((rule) => keyOf(rule) === key && rule.scope.startsWith(`${props.filter.key}~`))?.scope ?? props.filter.options[0]?.scope ?? "";
  const choose = (key: string, scope: string): void => {
    props.onChange([...props.rules.filter((rule) => !(keyOf(rule) === key && rule.scope.startsWith(`${props.filter.key}~`))), ruleFor(key, scope)]);
  };
  return (
    <div className="table-wrap">
      <table className="stack-on-tablet" aria-label={t("settings.widgetEditor.peopleTable", { section: props.named })}>
        <caption>{t("settings.widgetEditor.peopleLabel")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("settings.widgetEditor.group")}</th>
            {props.filter.options.map((option) => <th key={option.scope} scope="col">{viewLabel(option)}</th>)}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((target) => (
            <tr key={target.key}>
              <th scope="row">{target.name}</th>
              {props.filter.options.map((option) => (
                <td key={option.scope} data-label={viewLabel(option)}>
                  <input type="radio" name={`${props.filter.key}-${target.key}`} aria-label={t("settings.widgetEditor.peopleViewFor", { name: target.name, view: viewLabel(option), section: props.named })}
                    checked={chosen(target.key) === option.scope} onChange={() => { choose(target.key, option.scope); }} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The filters of one service entry, in the server's order. */
interface EntryFilters {
  readonly entryId: string;
  readonly section: string;
  readonly filters: readonly ScopeSection[];
}

function byEntry(sections: readonly ScopeSection[]): EntryFilters[] {
  const entries = new Map<string, EntryFilters>();
  for (const section of sections) {
    const found = entries.get(section.entryId);
    entries.set(section.entryId, { entryId: section.entryId, section: section.section, filters: [...(found?.filters ?? []), section] });
  }
  return [...entries.values()];
}

export function ScopeRulesTable(props: Props): JSX.Element {
  const { t } = useTranslation();
  /** "All" and "None" come from the server in English; they're recognised by their kind. */
  const label = (option: ScopeOption): string => (option.kind === "all" ? t("settings.widgetEditor.allChoice") : option.kind === "unset" ? t("settings.widgetEditor.noneChoice") : option.label);
  const [options, setOptions] = useState<readonly ScopeSection[] | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  /** Groups added to a service that have no ticks yet, by service entry. */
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
  /** Rules belong to a filter by their prefix ("<entry>:<filter>:" or "<entry>:<filter>~"). */
  const inFilter = (filter: ScopeSection, scope: string): boolean => scope.startsWith(`${filter.key}:`) || scope.startsWith(`${filter.key}~`);
  return (
    <>
      {byEntry(options).map(({ entryId, section, filters }) => {
        const inEntry = (scope: string): boolean => filters.some((filter) => inFilter(filter, scope));
        const rowKeys = [...new Set([
          ...props.rules.filter((rule) => inEntry(rule.scope)).map(keyOf),
          ...(added[entryId] ?? []),
        ])];
        const rows = targets.filter((target) => rowKeys.includes(target.key));
        const addable = targets.filter((target) => !rowKeys.includes(target.key));
        const remove = (key: string): void => {
          props.onChange(props.rules.filter((rule) => !(keyOf(rule) === key && inEntry(rule.scope))));
          setAdded({ ...added, [entryId]: (added[entryId] ?? []).filter((id) => id !== key) });
        };
        return (
          <fieldset key={entryId} className="choice data-filter" aria-label={t("settings.widgetEditor.filterLabel", { section })}>
            <legend>{section}</legend>
            {rows.length === 0 ? <p className="muted">{t("settings.widgetEditor.noGroupSees", { section })}</p> : filters.map((filter) => {
              // A service with one filter is named alone ("Sonarr"); with several, each table adds its filter ("Client · States").
              const named = filters.length > 1 ? t("settings.widgetEditor.filterOf", { section, filter: filter.kind === "people" ? t("settings.widgetEditor.peopleLabel") : filter.label }) : section;
              if (filter.kind === "people") {
                return <PeopleViews key={filter.key} filter={filter} rows={rows} rules={props.rules} named={named} onChange={props.onChange} />;
              }
              if (filter.error !== undefined) {
                return (
                  <div key={filter.key}>
                    <p className="error" role="alert">{t("settings.widgetEditor.tagsFailed", { section: named, error: filter.error })}</p>
                    <p className="muted">{t("settings.widgetEditor.tagsFailedHelp")}</p>
                  </div>
                );
              }
              return (
                <div key={filter.key} className="table-wrap">
                  <table className="stack-on-tablet" aria-label={named}>
                    {filters.length > 1 ? <caption>{filter.label}</caption> : null}
                    <thead>
                      <tr>
                        <th scope="col">{t("settings.widgetEditor.group")}</th>
                        {filter.options.map((option) => <th key={option.scope} scope="col">{label(option)}</th>)}
                        <th scope="col"><span className="sr-only">{t("common.remove")}</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((target) => {
                        const none = !props.rules.some((rule) => keyOf(rule) === target.key && inFilter(filter, rule.scope));
                        return (
                          <tr key={target.key}>
                            <th scope="row">{target.name}{none ? <span className="muted"> · {t("settings.widgetEditor.seesNothing")}</span> : null}</th>
                            {filter.options.map((option) => (
                              <td key={option.scope} data-label={label(option)}><input type="checkbox" aria-label={t("settings.widgetEditor.groupSeesTag", { name: target.name, tag: label(option), section: named })} checked={has(target.key, option.scope)} onChange={() => { toggle(target.key, option.scope); }} /></td>
                            ))}
                            <td><button type="button" className="secondary small" aria-label={t("settings.widgetEditor.removeFromFilter", { name: target.name, section })} onClick={() => { remove(target.key); }}>{t("common.remove")}</button></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              );
            })}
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
            {filters.filter((filter) => filter.kind === "people").map((filter) => (
              <LinkedAccountsEditor key={`${filter.key}-links`} widgetId={props.widgetId} entryId={entryId} section={section} people={props.people} accounts={filter.accounts} accountsError={filter.accountsError} emailMatch={filter.emailMatch} />
            ))}
          </fieldset>
        );
      })}
    </>
  );
}
