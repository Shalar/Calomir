/**
 * Purpose: Account → Profile's email address: whether it's confirmed, sending a confirmation link, and changing it.
 * Responsibilities: Show the address and its status; send a confirmation link to it; change it in a dialog (the
 *                   current password, then a link to the new address; the old one is told). Local accounts only.
 * Public APIs: EmailSection
 * Dependencies: react, react-i18next, ../api/http, ../ui (Dialog, Field, PasswordInput, use-form-errors)
 * Notes: The address changes only once the new one is confirmed. The server refuses all of this for single sign-on
 *        accounts, whose address comes from the provider.
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, postJson, putJson } from "../api/http.js";
import { Dialog } from "../ui/Dialog.js";
import { Field } from "../ui/Field.js";
import { NO_ERRORS } from "../ui/form-errors.js";
import { PasswordInput } from "../ui/PasswordInput.js";
import { useFormErrors, type Failure } from "../ui/use-form-errors.js";

export function EmailSection(props: { readonly email: string | null; readonly verified: boolean; readonly local: boolean }): JSX.Element {
  const { t } = useTranslation();
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [changing, setChanging] = useState(false);
  const send = async (): Promise<void> => {
    try {
      await postJson("/api/me/email/verify", {});
      setStatus(t("account.verificationSent"));
    } catch (caught: unknown) {
      setStatus(errorText(caught));
    }
  };
  return (
    <>
      <dt>{t("account.email")}</dt>
      <dd>
        {props.email ?? <span className="muted">{t("account.noEmail")}</span>}
        {props.email === null ? null : <span className={`badge${props.verified ? "" : " warn"}`}>{props.verified ? t("account.emailConfirmed") : t("account.emailUnconfirmed")}</span>}
        {props.local ? (
          <span className="row">
            {props.email !== null && !props.verified ? <button type="button" className="secondary small" onClick={() => { void send(); }}>{t("account.sendConfirmation")}</button> : null}
            <button type="button" className="secondary small" onClick={() => { setChanging(true); setStatus(undefined); }}>{t("account.changeEmail")}</button>
          </span>
        ) : null}
        {status === undefined ? null : <span className="detail-line muted" role="status">{status}</span>}
        {changing ? <ChangeEmailDialog onDone={(message) => { setChanging(false); if (message !== undefined) { setStatus(message); } }} /> : null}
      </dd>
    </>
  );
}

function ChangeEmailDialog(props: { readonly onDone: (message: string | undefined) => void }): JSX.Element {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const { errors, check } = useFormErrors({
    email: { required: t("account.newEmailRequired"), invalid_email: t("account.newEmailFormat"), duplicate: t("account.newEmailTaken") },
    currentPassword: { required: t("account.currentPasswordRequired") },
  }, failure);
  const submit = async (): Promise<void> => {
    const missing = [
      ...(email.trim() === "" ? [{ path: "email", code: "required" } as const] : []),
      ...(password === "" ? [{ path: "currentPassword", code: "required" } as const] : []),
    ];
    if (!check(missing)) {
      return;
    }
    try {
      await putJson("/api/me/email", { email: email.trim(), currentPassword: password });
      props.onDone(t("account.changeSent", { email: email.trim() }));
    } catch (caught: unknown) {
      setFailure({ caught });
    }
  };
  return (
    <Dialog title={t("account.changeEmail")} error={errors.general} failure={errors === NO_ERRORS ? undefined : errors} onCancel={() => { props.onDone(undefined); }}
      onSubmit={() => { void submit(); }}
      actions={<><button type="submit">{t("account.sendConfirmation")}</button><button type="button" className="secondary" onClick={() => { props.onDone(undefined); }}>{t("common.cancel")}</button></>}>
      <p className="muted">{t("account.changeEmailHelp")}</p>
      <Field id="new-email" label={t("account.newEmail")} required error={errors.fields["email"]}>
        {(control) => <input {...control} type="email" autoComplete="email" value={email} onChange={(event) => { setEmail(event.target.value); }} />}
      </Field>
      <Field id="email-current-password" label={t("security.currentPassword")} required error={errors.fields["currentPassword"]}>
        {(control) => <PasswordInput control={control} autoComplete="current-password" value={password} onChange={setPassword} />}
      </Field>
    </Dialog>
  );
}
