/**
 * Purpose: People's own sources in widgets, as admins see them: under pseudonyms, never their owners' names for them.
 * Responsibilities: List sources (widget, person, kind, pseudonym, origin, added, last used), filter them by person
 *                   and widget, and stop one after a confirmation; its owner then sees "Removed by an administrator".
 * Public APIs: PersonalSources
 * Dependencies: react, react-i18next, ../api/http, ./use-resource, ../ui/ConfirmDialog
 * Notes: Used on the Secrets page's Personal tab (Manage secrets) and for one person from the Users page (Manage
 *        users); each loads and removes through its own route. Stopping wipes the source's address and credential.
 */
import { useCallback, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, getJson } from "../api/http.js";
import { ConfirmDialog } from "../ui/ConfirmDialog.js";
import { useResource } from "./use-resource.js";

interface SourceView {
  readonly id: string;
  readonly widgetId: string;
  readonly widgetTitle: string;
  readonly userId: string;
  readonly userName: string;
  readonly kind: string;
  readonly origin: string;
  readonly pseudonym: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
}

interface Props {
  /** GET route listing the sources. */
  readonly from: string;
  /** DELETE route for one source. */
  readonly removeAt: (id: string) => string;
  /** Show the person column and the filters (every person's sources). */
  readonly everyone: boolean;
}

export function PersonalSources(props: Props): JSX.Element {
  const { t, i18n } = useTranslation();
  const sources = useResource(useCallback(() => getJson<SourceView[]>(props.from), [props.from]));
  const [person, setPerson] = useState("");
  const [widget, setWidget] = useState("");
  const [removing, setRemoving] = useState<SourceView | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const all = sources.data ?? [];
  const shown = all.filter((source) => (person === "" || source.userId === person) && (widget === "" || source.widgetId === widget));
  const date = (value: string | null): string => (value === null ? t("settings.personalSources.never") : new Date(value).toLocaleDateString(i18n.language));
  const unique = (pairs: readonly (readonly [string, string])[]): [string, string][] => [...new Map(pairs).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  return (
    <>
      <p className="muted">{t("settings.personalSources.intro")}</p>
      {sources.error === undefined ? null : <p className="error" role="alert">{sources.error}</p>}
      {props.everyone && all.length > 0 ? (
        <div className="row">
          <select aria-label={t("settings.personalSources.filterPerson")} value={person} onChange={(event) => { setPerson(event.target.value); }}>
            <option value="">{t("settings.personalSources.everyone")}</option>
            {unique(all.map((source) => [source.userId, source.userName])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <select aria-label={t("settings.personalSources.filterWidget")} value={widget} onChange={(event) => { setWidget(event.target.value); }}>
            <option value="">{t("settings.personalSources.allWidgets")}</option>
            {unique(all.map((source) => [source.widgetId, source.widgetTitle])).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
          </select>
        </div>
      ) : null}
      {sources.data !== undefined && shown.length === 0 ? <p className="muted">{t("settings.personalSources.none")}</p> : (
        <div className="table-wrap">
          <table className="stack-on-phone">
            <thead>
              <tr>
                <th scope="col">{t("settings.personalSources.source")}</th>
                {props.everyone ? <th scope="col">{t("settings.personalSources.person")}</th> : null}
                <th scope="col">{t("settings.personalSources.widget")}</th>
                <th scope="col">{t("settings.personalSources.goesTo")}</th>
                <th scope="col">{t("settings.personalSources.added")}</th>
                <th scope="col">{t("settings.personalSources.lastUsed")}</th>
                <th scope="col"><span className="sr-only">{t("common.actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((source) => (
                <tr key={source.id}>
                  <td>{source.pseudonym}<span className="detail-line muted">{source.kind}</span></td>
                  {props.everyone ? <td data-label={t("settings.personalSources.person")}>{source.userName}</td> : null}
                  <td data-label={t("settings.personalSources.widget")}>{source.widgetTitle}</td>
                  <td data-label={t("settings.personalSources.goesTo")}><code className="origin">{source.origin}</code></td>
                  <td data-label={t("settings.personalSources.added")}>{date(source.createdAt)}</td>
                  <td data-label={t("settings.personalSources.lastUsed")}>{date(source.lastUsedAt)}</td>
                  <td><button type="button" className="secondary" aria-label={t("settings.personalSources.removeOne", { name: source.pseudonym })} onClick={() => { setError(undefined); setRemoving(source); }}>{t("settings.personalSources.remove")}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {removing === undefined ? null : (
        <ConfirmDialog title={t("settings.personalSources.removeTitle", { name: removing.pseudonym })} message={t("settings.personalSources.removeText", { person: removing.userName })}
          confirmLabel={t("settings.personalSources.remove")} error={error} onCancel={() => { setRemoving(undefined); }}
          onConfirm={async () => {
            const failed = await sources.attempt(() => deleteJson(props.removeAt(removing.id)));
            setError(failed);
            if (failed === undefined) {
              setRemoving(undefined);
            }
            return failed === undefined;
          }} />
      )}
    </>
  );
}
