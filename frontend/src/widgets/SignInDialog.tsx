/**
 * Purpose: "Sign in" for a widget on Home: the viewer's own sign-ins to the services each person signs in to
 *          themselves (their Seerr account, say), so the widget's calls to them go out as the viewer.
 * Responsibilities: List those services with whether the viewer is signed in; sign in (a username and password, or a
 *                   key, as the service takes; or at the service itself: approving Calomir on Plex's page, or entering a
 *                   Quick Connect code in a Jellyfin app, while the dialog waits) and sign out. The server tries a
 *                   sign-in before saving it.
 * Public APIs: SignInDialog
 * Dependencies: react, react-i18next, ../api/http, ../ui (Dialog, Field, PasswordInput, form-errors),
 *               ../admin/widgets/widget-admin-types
 * Notes: Drawn by Calomir, never by the widget, so the widget never sees a password or key. The address is the
 *        admin's and isn't shown or changeable here. Nothing typed is kept after it's sent.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, getJson, postJson, putJson } from "../api/http.js";
import type { SecretSpec } from "../admin/widgets/widget-admin-types.js";
import { Dialog } from "../ui/Dialog.js";
import { Field } from "../ui/Field.js";
import { formErrorsFrom, NO_ERRORS, type FormErrors, type FormSpec } from "../ui/form-errors.js";
import { PasswordInput } from "../ui/PasswordInput.js";

interface SignInService {
  readonly entryId: string;
  readonly name: string;
  readonly label: string;
  readonly secret: SecretSpec;
  /** Signed in to at the service itself: approving Calomir on plex.tv, or Jellyfin's Quick Connect. */
  readonly flow?: "plex" | "jellyfin" | "oauth";
  readonly signedIn: boolean;
  /** Signed in before the service's address changed: that sign-in was erased. */
  readonly moved?: true;
}

/** A sign-in at the service, while the dialog waits for it. */
interface Flow {
  readonly entryId: string;
  readonly flowId: string;
  readonly url?: string;
  readonly code?: string;
}

const POLL_MS = 2000;

const EMPTY = { value: "", username: "", password: "" };

export function SignInDialog(props: { readonly widgetId: string; readonly title: string; readonly onClose: (changed: boolean) => void }): JSX.Element {
  const { t } = useTranslation();
  const [services, setServices] = useState<readonly SignInService[] | undefined>(undefined);
  /** The service being signed in to, if the form is open. */
  const [open, setOpen] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState(EMPTY);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [flow, setFlow] = useState<Flow | undefined>(undefined);
  /** For a service with a flow: type a key instead. */
  const [typing, setTyping] = useState(false);
  const base = `/api/widgets/${encodeURIComponent(props.widgetId)}/sign-ins`;
  const load = useCallback((): void => {
    getJson<{ services: SignInService[] }>(base).then((view) => {
      setServices(view.services);
      // With one service and no sign-in yet, open its form straight away.
      const only = view.services.length === 1 ? view.services[0] : undefined;
      setOpen((current) => current ?? (only !== undefined && !only.signedIn ? only.entryId : undefined));
    }, (caught: unknown) => { setErrors(formErrorsFrom(caught, {})); });
  }, [base]);
  useEffect(load, [load]);
  // While a flow waits, ask every two seconds whether the person approved it.
  useEffect(() => {
    if (flow === undefined) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      getJson<{ status: "waiting" | "done" }>(`${base}/${flow.entryId}/flow/${flow.flowId}`).then((state) => {
        if (state.status === "done") {
          setFlow(undefined);
          setOpen(undefined);
          setChanged(true);
          load();
        }
      }, (caught: unknown) => { setFlow(undefined); setErrors(formErrorsFrom(caught, {})); });
    }, POLL_MS);
    return (): void => { window.clearInterval(timer); };
  }, [flow, base, load]);
  const startFlow = (entryId: string): void => {
    setErrors(NO_ERRORS);
    postJson<Omit<Flow, "entryId">>(`${base}/${entryId}/flow`, {}).then((started) => { setFlow({ ...started, entryId }); },
      (caught: unknown) => { setErrors(formErrorsFrom(caught, {})); });
  };
  const service = services?.find((candidate) => candidate.entryId === open);
  const spec = service?.secret;
  const formSpec: FormSpec = {
    "credential.value": { required: t("widgets.sources.valueRequired"), invalid: t("widgets.sources.characters") },
    "credential.username": { required: t("widgets.sources.usernameRequired"), invalid: t("widgets.sources.characters") },
    "credential.password": { required: t("widgets.sources.passwordRequired"), invalid: t("widgets.sources.characters") },
  };
  const signIn = async (): Promise<void> => {
    if (service === undefined) {
      return;
    }
    setErrors(NO_ERRORS);
    setBusy(true);
    try {
      const credential = spec?.type === "login" ? { type: "login", username: draft.username, password: draft.password } : { type: "key", value: draft.value };
      await putJson(`${base}/${service.entryId}`, { credential });
      setDraft(EMPTY);
      setOpen(undefined);
      setChanged(true);
      load();
    } catch (caught: unknown) {
      setErrors(formErrorsFrom(caught, formSpec));
    } finally {
      setBusy(false);
    }
  };
  const signOut = (entryId: string): void => {
    deleteJson(`${base}/${entryId}`).then(() => { setChanged(true); load(); }, (caught: unknown) => { setErrors(formErrorsFrom(caught, {})); });
  };
  const keyLabel = spec?.type === "key" ? spec.label ?? t("widgets.sources.secretTypes.key") : "";
  /** The form is for typing: a service without a flow, or one whose person chose to type a key. */
  const showForm = service !== undefined && (service.flow === undefined || (typing && service.flow !== "oauth"));

  return (
    <Dialog title={t("widgets.signIn.title", { widget: props.title })} error={errors.general} failure={errors === NO_ERRORS ? undefined : errors}
      onCancel={() => { props.onClose(changed); }} onSubmit={() => { void signIn(); }}
      actions={<>{!showForm ? null : <button type="submit" disabled={busy}>{busy ? t("widgets.signIn.checking") : t("widgets.signIn.signIn")}</button>}<button type="button" className="secondary" onClick={() => { props.onClose(changed); }}>{t("widgets.sources.done")}</button></>}>
      <p className="muted">{t("widgets.signIn.intro")}</p>
      {services === undefined ? null : (
        <ul className="own-sources">
          {services.map((candidate) => (
            <li key={candidate.entryId} className="row">
              <span>
                <strong>{candidate.name}</strong> <span className="muted">{candidate.label}</span>
                <span className="detail-line muted">{candidate.signedIn ? t("widgets.signIn.signedIn") : candidate.moved === true ? t("widgets.signIn.moved", { service: candidate.name }) : t("widgets.signIn.notSignedIn")}</span>
              </span>
              {candidate.signedIn ? (
                <span className="row">
                  <button type="button" className="secondary small" onClick={() => { setErrors(NO_ERRORS); setDraft(EMPTY); setTyping(false); setFlow(undefined); setOpen(candidate.entryId); }}>{t("widgets.signIn.change", { service: candidate.name })}</button>
                  <button type="button" className="secondary small" onClick={() => { signOut(candidate.entryId); }}>{t("widgets.signIn.signOut", { service: candidate.name })}</button>
                </span>
              ) : open === candidate.entryId ? null : (
                <button type="button" className="secondary small" onClick={() => { setErrors(NO_ERRORS); setDraft(EMPTY); setTyping(false); setFlow(undefined); setOpen(candidate.entryId); }}>{t("widgets.signIn.signInTo", { service: candidate.name })}</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {service?.flow === undefined || (typing && service.flow !== "oauth") ? null : (
        <fieldset className="choice">
          <legend>{t("widgets.signIn.formTitle", { service: service.name })}</legend>
          {flow?.entryId !== service.entryId ? (
            <>
              <p className="muted">{service.flow === "oauth" ? t("widgets.signIn.flowIntro.oauth", { service: service.label }) : t(`widgets.signIn.flowIntro.${service.flow}`)}</p>
              <div className="row">
                <button type="button" onClick={() => { startFlow(service.entryId); }}>{service.flow === "oauth" ? t("widgets.signIn.withFlow.oauth", { service: service.label }) : t(`widgets.signIn.withFlow.${service.flow}`)}</button>
                {service.flow === "oauth" ? null : <button type="button" className="secondary" onClick={() => { setTyping(true); }}>{t("widgets.signIn.typeInstead", { label: keyLabel })}</button>}
              </div>
            </>
          ) : flow.code !== undefined ? (
            <>
              <p>{service.flow === "jellyfin" ? t("widgets.signIn.approveAt.jellyfin") : t("widgets.signIn.approveAt.device", { service: service.label })}</p>
              <p className="sign-in-code" aria-label={t("widgets.signIn.codeLabel")}>{flow.code}</p>
              {flow.url === undefined ? null : <p><a className="button" href={flow.url} target="_blank" rel="noopener noreferrer">{t("widgets.signIn.openService", { service: service.label })}</a></p>}
              <p className="muted" role="status">{t("widgets.signIn.waiting")}</p>
            </>
          ) : (
            <>
              <p>{service.flow === "plex" ? t("widgets.signIn.approveAt.plex") : t("widgets.signIn.approveAt.oauth", { service: service.label })}</p>
              <p><a className="button" href={flow.url} target="_blank" rel="noopener noreferrer">{service.flow === "plex" ? t("widgets.signIn.openPlex") : t("widgets.signIn.openService", { service: service.label })}</a></p>
              <p className="muted" role="status">{t("widgets.signIn.waiting")}</p>
            </>
          )}
        </fieldset>
      )}
      {!showForm ? null : (
        <fieldset className="choice">
          <legend>{t("widgets.signIn.formTitle", { service: service.name })}</legend>
          {spec?.type === "login" ? (
            <>
              <Field id="sign-in-username" label={t("widgets.sources.username")} required help={spec.help} error={errors.fields["credential.username"]}>
                {(control) => <input {...control} type="text" autoComplete="username" value={draft.username} onChange={(event) => { setDraft({ ...draft, username: event.target.value }); }} />}
              </Field>
              <Field id="sign-in-password" label={t("widgets.sources.password")} required error={errors.fields["credential.password"]}>
                {(control) => <PasswordInput control={control} autoComplete="current-password" value={draft.password} onChange={(password) => { setDraft({ ...draft, password }); }} />}
              </Field>
            </>
          ) : (
            <Field id="sign-in-value" label={keyLabel} required help={spec?.help} error={errors.fields["credential.value"]}>
              {(control) => <PasswordInput control={control} autoComplete="off" value={draft.value} onChange={(value) => { setDraft({ ...draft, value }); }} />}
            </Field>
          )}
        </fieldset>
      )}
    </Dialog>
  );
}
