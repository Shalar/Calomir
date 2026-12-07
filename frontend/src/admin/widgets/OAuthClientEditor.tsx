/**
 * Purpose: The OAuth app for one of a widget's services that people sign in to with OAuth (Google, Trakt…): the
 *          admin registers Calomir at the provider once and enters its client id and secret here.
 * Responsibilities: Show the redirect address to register (or that Calomir's public address isn't set), the saved
 *                   client id and whether a secret is kept; save a client (the server checks it with the provider
 *                   first) and remove it. Saves at once, for a saved widget.
 * Public APIs: OAuthClientEditor
 * Dependencies: react, react-i18next, ../../api/http, ../../ui/Field, ../../ui/PasswordInput
 * Notes: The secret is write-only: it's never shown again, and leaving the field empty keeps the saved one. The
 *        client can't read anyone's data by itself; each person still allows Calomir at the provider.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, errorText, getJson, putJson } from "../../api/http.js";
import { Field } from "../../ui/Field.js";
import { PasswordInput } from "../../ui/PasswordInput.js";

interface Clients {
  readonly redirectUri: string | null;
  readonly clients: readonly { readonly serviceEntryId: string; readonly clientId: string; readonly hasSecret: boolean }[];
}

export function OAuthClientEditor(props: { readonly widgetId: string | undefined; readonly entryId: string; readonly service: string }): JSX.Element {
  const { t } = useTranslation();
  const [view, setView] = useState<Clients | undefined>(undefined);
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const { widgetId, entryId } = props;
  const base = widgetId === undefined ? undefined : `/api/admin/widgets/${widgetId}/oauth-clients`;
  const load = useCallback((): void => {
    if (base !== undefined) {
      getJson<Clients>(base).then((next) => {
        setView(next);
        setClientId(next.clients.find((client) => client.serviceEntryId === entryId)?.clientId ?? "");
      }, (caught: unknown) => { setError(errorText(caught)); });
    }
  }, [base, entryId]);
  useEffect(load, [load]);
  const saved = view?.clients.find((client) => client.serviceEntryId === entryId);
  const save = (): void => {
    setError(undefined);
    setStatus(t("settings.widgetEditor.oauthChecking"));
    putJson(`${base ?? ""}/${entryId}`, { clientId: clientId.trim(), ...(secret === "" ? {} : { clientSecret: secret }) }).then(() => {
      setSecret("");
      setStatus(t("settings.widgetEditor.oauthSaved"));
      load();
    }, (caught: unknown) => { setStatus(undefined); setError(errorText(caught)); });
  };
  const remove = (): void => {
    setError(undefined);
    deleteJson(`${base ?? ""}/${entryId}`).then(() => { setStatus(undefined); setClientId(""); load(); }, (caught: unknown) => { setError(errorText(caught)); });
  };
  if (widgetId === undefined) {
    return <p className="muted">{t("settings.widgetEditor.oauthSaveFirst", { service: props.service })}</p>;
  }
  return (
    <div className="oauth-client">
      <p className="muted">{t("settings.widgetEditor.oauthIntro", { service: props.service })}</p>
      {view === undefined ? null : view.redirectUri === null
        ? <p className="muted">{t("settings.widgetEditor.oauthNoPublicUrl")}</p>
        : <p>{t("settings.widgetEditor.oauthRedirect")} <code>{view.redirectUri}</code></p>}
      <Field id={`oauth-client-${entryId}`} label={t("settings.widgetEditor.oauthClientId")} required>
        {(control) => <input {...control} type="text" autoComplete="off" spellCheck={false} value={clientId} onChange={(event) => { setClientId(event.target.value); }} />}
      </Field>
      <Field id={`oauth-secret-${entryId}`} label={t("settings.widgetEditor.oauthClientSecret")} optional help={saved?.hasSecret === true ? t("settings.widgetEditor.oauthSecretKept") : t("settings.widgetEditor.oauthSecretHelp")}>
        {(control) => <PasswordInput control={control} autoComplete="off" value={secret} onChange={setSecret} />}
      </Field>
      <div className="row">
        <button type="button" className="secondary" disabled={clientId.trim() === ""} onClick={save}>{t("settings.widgetEditor.oauthSave")}</button>
        {saved === undefined ? null : <button type="button" className="secondary" onClick={remove}>{t("settings.widgetEditor.oauthRemove")}</button>}
        {status === undefined ? null : <span className="muted" role="status">{status}</span>}
      </div>
      {error === undefined ? null : <p className="error" role="alert">{error}</p>}
    </div>
  );
}
