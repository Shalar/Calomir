/**
 * Purpose: Settings → System → Email: how Calomir sends email (password resets, address confirmations).
 * Responsibilities: Edit the SMTP server, security, sign-in, sender and the address links in emails point to; switch
 *                   sending on or off; send a test email to one's own address. Errors show next to their field.
 * Public APIs: EmailPage
 * Dependencies: react, react-i18next, ../api/http, ../ui (Field, PasswordInput, Switch, form-errors)
 * Notes: Needs settings.manage. The SMTP password is write-only: leave it empty to keep the stored one. The public
 *        address defaults to the one this page is open at; links are built from it, never from a request.
 */
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, getJson, postJson, putJson } from "../api/http.js";
import { Field } from "../ui/Field.js";
import { formErrorsFrom, NO_ERRORS, type FormErrors } from "../ui/form-errors.js";
import { PasswordInput } from "../ui/PasswordInput.js";
import { Switch } from "../ui/Switch.js";

interface EmailSettings {
  readonly enabled: boolean;
  readonly host: string;
  readonly port: number;
  readonly security: "tls" | "starttls" | "none";
  readonly username: string;
  readonly from: string;
  readonly publicUrl: string;
  readonly hasPassword: boolean;
}

export function EmailPage(): JSX.Element {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<EmailSettings | undefined>(undefined);
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [testState, setTestState] = useState<string | undefined>(undefined);
  useEffect(() => {
    getJson<EmailSettings>("/api/admin/email").then((loaded) => {
      setDraft(loaded.publicUrl === "" ? { ...loaded, publicUrl: window.location.origin } : loaded);
    }, (caught: unknown) => { setErrors({ ...NO_ERRORS, general: errorText(caught) }); });
  }, []);
  if (draft === undefined) {
    return <section className="page" aria-busy="true">{errors.general === undefined ? null : <p className="error" role="alert">{errors.general}</p>}</section>;
  }
  const spec = { host: {}, port: {}, security: {}, username: {}, password: {}, from: { invalid_email: t("settings.email.fromFormat") }, publicUrl: { invalid_url: t("settings.email.publicUrlFormat") } };
  const save = async (): Promise<void> => {
    setNotice(undefined);
    try {
      const saved = await putJson<EmailSettings>("/api/admin/email", {
        enabled: draft.enabled, host: draft.host, port: draft.port, security: draft.security, username: draft.username, from: draft.from,
        publicUrl: draft.publicUrl, ...(password === "" ? {} : { password }),
      });
      setDraft(saved);
      setPassword("");
      setErrors(NO_ERRORS);
      setNotice(t("common.saved"));
    } catch (caught: unknown) {
      setErrors(formErrorsFrom(caught, spec));
    }
  };
  const test = async (): Promise<void> => {
    setTestState(t("settings.email.testing"));
    try {
      await postJson("/api/admin/email/test", {});
      setTestState(t("settings.email.testSent"));
    } catch (caught: unknown) {
      setTestState(errorText(caught));
    }
  };
  const text = (key: "host" | "username" | "from" | "publicUrl", label: string, required: boolean, help?: string): JSX.Element => (
    <Field id={`email-${key}`} label={label} required={required} optional={!required} error={errors.fields[key]} {...(help === undefined ? {} : { help })}>
      {(control) => <input {...control} type="text" value={draft[key]} onChange={(event) => { setDraft({ ...draft, [key]: event.target.value }); }} />}
    </Field>
  );
  return (
    <section className="page">
      <h1>{t("settings.pages.email")}</h1>
      <p className="muted">{t("settings.email.intro")}</p>
      <form className="card wide" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        {errors.general === undefined ? null : <p className="error" role="alert">{errors.general}</p>}
        {notice === undefined ? null : <p className="muted" role="status">{notice}</p>}
        <div className="row job-head">
          <span>{t("settings.email.enabled")}</span>
          <Switch checked={draft.enabled} label={t("settings.email.enabled")} onChange={(enabled) => { setDraft({ ...draft, enabled }); }} />
        </div>
        {text("host", t("settings.email.host"), true)}
        <Field id="email-port" label={t("settings.email.port")} required error={errors.fields["port"]}>
          {(control) => <input {...control} type="number" min={1} max={65535} value={draft.port} onChange={(event) => { setDraft({ ...draft, port: Number(event.target.value) }); }} />}
        </Field>
        <Field id="email-security" label={t("settings.email.security")} error={errors.fields["security"]}>
          {(control) => (
            <select {...control} value={draft.security} onChange={(event) => {
              const security = event.target.value as EmailSettings["security"];
              setDraft({ ...draft, security, port: security === "tls" ? 465 : draft.port === 465 ? 587 : draft.port });
            }}>
              <option value="starttls">{t("settings.email.starttls")}</option>
              <option value="tls">{t("settings.email.tls")}</option>
              <option value="none">{t("settings.email.none")}</option>
            </select>
          )}
        </Field>
        {text("username", t("settings.email.username"), false)}
        <Field id="email-password" label={draft.hasPassword ? t("settings.email.passwordKeep") : t("settings.email.password")} error={errors.fields["password"]}>
          {(control) => <PasswordInput control={control} autoComplete="off" value={password} onChange={setPassword} />}
        </Field>
        {text("from", t("settings.email.from"), true)}
        {text("publicUrl", t("settings.email.publicUrl"), true, t("settings.email.publicUrlHelp"))}
        <div className="row">
          <button type="submit">{t("common.save")}</button>
          <button type="button" className="secondary" onClick={() => { void test(); }}>{t("settings.email.test")}</button>
          {testState === undefined ? null : <span className="muted" role="status">{testState}</span>}
        </div>
      </form>
    </section>
  );
}
