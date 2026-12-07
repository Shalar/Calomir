/**
 * Purpose: Links people to their accounts on one of a widget's services, for its people views ("Self and anonymous").
 * Responsibilities: List the service's links, add one (a person and their account: picked from the service's
 *                   accounts when the widget lists them, typed otherwise), remove one, and link people by matching
 *                   emails where the accounts say theirs. Saves at once.
 * Public APIs: LinkedAccountsEditor
 * Dependencies: react, react-i18next, ../../api/http, ../../app/types
 * Notes: Only admins link accounts, never the person, so nobody can claim someone else's rows. An account linked to
 *        a second person moves to them (the server keeps one person per account and service).
 */
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, errorText, getJson, postJson, putJson } from "../../api/http.js";
import type { PersonName } from "../../app/types.js";

interface Link {
  readonly id: string;
  readonly userId: string;
  readonly serviceEntryId: string;
  readonly externalId: string;
}

interface Props {
  readonly widgetId: string;
  readonly entryId: string;
  /** The service entry's name. */
  readonly section: string;
  readonly people: readonly PersonName[];
  /** The service's accounts, when the widget lists them. */
  readonly accounts?: readonly { readonly id: string; readonly label: string }[] | undefined;
  readonly accountsError?: string | undefined;
  /** The service's accounts say their email: offer "Link by email". */
  readonly emailMatch?: boolean | undefined;
}

export function LinkedAccountsEditor(props: Props): JSX.Element {
  const { t } = useTranslation();
  const [links, setLinks] = useState<readonly Link[] | undefined>(undefined);
  const [person, setPerson] = useState("");
  const [account, setAccount] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  const [matched, setMatched] = useState<string | undefined>(undefined);
  const base = `/api/admin/widgets/${props.widgetId}/linked-accounts`;
  const load = (): void => {
    getJson<Link[]>(base).then((all) => { setLinks(all.filter((link) => link.serviceEntryId === props.entryId)); }, (caught: unknown) => { setError(errorText(caught)); });
  };
  useEffect(load, [base, props.entryId]);

  const nameOf = (userId: string): string => {
    const found = props.people.find((candidate) => candidate.id === userId);
    return found === undefined ? userId : t("settings.widgetEditor.personRow", { name: found.displayName, username: found.username });
  };
  const accountName = (id: string): string => props.accounts?.find((candidate) => candidate.id === id)?.label ?? id;
  const link = (): void => {
    setError(undefined);
    putJson(base, { userId: person, serviceEntryId: props.entryId, externalId: account.trim() }).then(() => {
      setPerson("");
      setAccount("");
      load();
    }, (caught: unknown) => { setError(errorText(caught)); });
  };
  const byEmail = (): void => {
    setError(undefined);
    setMatched(undefined);
    postJson<{ linked: number; ambiguous: number }>(`${base}/by-email`, { serviceEntryId: props.entryId }).then((result) => {
      setMatched(t("settings.widgetEditor.linkedByEmail", { count: result.linked }) + (result.ambiguous === 0 ? "" : ` ${t("settings.widgetEditor.linkedByEmailAmbiguous", { count: result.ambiguous })}`));
      load();
    }, (caught: unknown) => { setError(errorText(caught)); });
  };
  const unlink = (id: string): void => {
    setError(undefined);
    deleteJson(`${base}/${id}`).then(load, (caught: unknown) => { setError(errorText(caught)); });
  };
  const listed = props.accounts !== undefined && props.accounts.length > 0;
  return (
    <div className="linked-accounts">
      <h4>{t("settings.widgetEditor.linkedHeading")}</h4>
      <p className="muted">{t("settings.widgetEditor.linkedHelp")}</p>
      {props.accountsError === undefined ? null : <p className="error" role="alert">{t("settings.widgetEditor.accountsFailed", { section: props.section, error: props.accountsError })}</p>}
      {links === undefined ? <p aria-busy="true">{t("common.loading")}</p> : links.length === 0 ? <p className="muted">{t("settings.widgetEditor.noLinks")}</p> : (
        <ul className="plain-list">
          {links.map((one) => (
            <li key={one.id} className="row">
              <span>{t("settings.widgetEditor.linkedRow", { name: nameOf(one.userId), account: accountName(one.externalId) })}</span>
              <button type="button" className="secondary small" aria-label={t("settings.widgetEditor.unlink", { name: nameOf(one.userId), section: props.section })} onClick={() => { unlink(one.id); }}>{t("settings.widgetEditor.unlinkShort")}</button>
            </li>
          ))}
        </ul>
      )}
      <div className="row">
        <select aria-label={t("settings.widgetEditor.linkPerson", { section: props.section })} value={person} onChange={(event) => { setPerson(event.target.value); }}>
          <option value="">{t("settings.widgetEditor.linkPersonPlaceholder")}</option>
          {props.people.map((candidate) => <option key={candidate.id} value={candidate.id}>{t("settings.widgetEditor.personRow", { name: candidate.displayName, username: candidate.username })}</option>)}
        </select>
        {listed ? (
          <select aria-label={t("settings.widgetEditor.linkAccount", { section: props.section })} value={account} onChange={(event) => { setAccount(event.target.value); }}>
            <option value="">{t("settings.widgetEditor.linkAccountPlaceholder")}</option>
            {(props.accounts ?? []).map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}
          </select>
        ) : (
          <input type="text" maxLength={255} aria-label={t("settings.widgetEditor.linkAccountId", { section: props.section })} placeholder={t("settings.widgetEditor.linkAccountIdPlaceholder")} value={account} onChange={(event) => { setAccount(event.target.value); }} />
        )}
        <button type="button" className="secondary" disabled={person === "" || account.trim() === ""} onClick={link}>{t("settings.widgetEditor.link")}</button>
      </div>
      {props.emailMatch === true ? (
        <div className="row">
          <button type="button" className="secondary" onClick={byEmail}>{t("settings.widgetEditor.linkByEmail")}</button>
          <span className="muted">{t("settings.widgetEditor.linkByEmailHelp")}</span>
        </div>
      ) : null}
      {matched === undefined ? null : <p className="muted" role="status">{matched}</p>}
      {error === undefined ? null : <p className="error" role="alert">{error}</p>}
    </div>
  );
}
