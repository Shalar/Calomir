/**
 * Purpose: The pages reached from email: asking for a password reset, choosing a new password, confirming an address.
 * Responsibilities: ForgotPasswordPage asks for a username or email and always shows the same answer;
 *                   ResetPasswordPage sets a new password from the link's token (the user's policy applies);
 *                   ConfirmEmailPage confirms the address in the link as soon as it opens; LinkAccountPage and
 *                   LinkAccountConfirmPage finish a first single sign-on held for an emailed account link.
 * Public APIs: ForgotPasswordPage, ResetPasswordPage, ConfirmEmailPage, LinkAccountPage, LinkAccountConfirmPage
 * Dependencies: react, react-i18next, react-router, ../api/http, ../ui (Field, PasswordInput, form-errors)
 * Notes: The token comes from the address (?token=) and is sent once; it's never stored in the browser.
 */
import { useEffect, useRef, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { errorText, postJson } from "../api/http.js";
import { Field } from "../ui/Field.js";
import { PasswordInput } from "../ui/PasswordInput.js";

export function ForgotPasswordPage(): JSX.Element {
  const { t } = useTranslation();
  const [login, setLogin] = useState("");
  const [state, setState] = useState<{ sent: boolean; error?: string; missing?: boolean }>({ sent: false });
  const submit = async (): Promise<void> => {
    if (login.trim() === "") {
      setState({ sent: false, missing: true });
      return;
    }
    try {
      await postJson("/api/auth/password/forgot", { login: login.trim() });
      setState({ sent: true });
    } catch (caught: unknown) {
      setState({ sent: false, error: errorText(caught) });
    }
  };
  return (
    <section className="page narrow">
      <h1>{t("emailLinks.forgotTitle")}</h1>
      {state.sent ? <p role="status">{t("emailLinks.forgotSent")}</p> : (
        <form className="card" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <p className="muted">{t("emailLinks.forgotHelp")}</p>
          {state.error === undefined ? null : <p className="error" role="alert">{state.error}</p>}
          <Field id="forgot-login" label={t("emailLinks.login")} required error={state.missing === true ? t("emailLinks.loginRequired") : undefined}>
            {(control) => <input {...control} type="text" autoComplete="username" value={login} onChange={(event) => { setLogin(event.target.value); }} />}
          </Field>
          <button type="submit">{t("emailLinks.sendLink")}</button>
        </form>
      )}
      <p><Link to="/signin">{t("emailLinks.backToSignIn")}</Link></p>
    </section>
  );
}

export function ResetPasswordPage(): JSX.Element {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [state, setState] = useState<{ done: boolean; error?: string; mismatch?: boolean }>({ done: false });
  const submit = async (): Promise<void> => {
    if (password === "" || password !== confirm) {
      setState({ done: false, mismatch: true });
      return;
    }
    try {
      await postJson("/api/auth/password/reset", { token, password });
      setState({ done: true });
    } catch (caught: unknown) {
      setState({ done: false, error: errorText(caught) });
    }
  };
  return (
    <section className="page narrow">
      <h1>{t("emailLinks.resetTitle")}</h1>
      {state.done ? <p role="status">{t("emailLinks.resetDone")} <Link to="/signin">{t("emailLinks.signIn")}</Link></p> : (
        <form className="card" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          {state.error === undefined ? null : <p className="error" role="alert">{state.error}</p>}
          <Field id="reset-password" label={t("emailLinks.newPassword")} required>
            {(control) => <PasswordInput control={control} autoComplete="new-password" value={password} onChange={setPassword} />}
          </Field>
          <Field id="reset-confirm" label={t("emailLinks.confirmPassword")} required error={state.mismatch === true ? t("emailLinks.mismatch") : undefined}>
            {(control) => <PasswordInput control={control} autoComplete="new-password" value={confirm} onChange={setConfirm} />}
          </Field>
          <button type="submit">{t("emailLinks.setPassword")}</button>
        </form>
      )}
    </section>
  );
}

export function ConfirmEmailPage(props: { readonly onConfirmed?: () => void }): JSX.Element {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  /** "working", "done", or the error message. */
  const [state, setState] = useState<string>("working");
  const sent = useRef(false);
  const { onConfirmed } = props;
  useEffect(() => {
    if (sent.current) {
      return; // Strict mode runs effects twice; a link is used once.
    }
    sent.current = true;
    postJson("/api/auth/email/confirm", { token }).then(() => { setState("done"); onConfirmed?.(); }, (caught: unknown) => { setState(errorText(caught)); });
  }, [token, onConfirmed]);
  return (
    <section className="page narrow">
      <h1>{t("emailLinks.confirmTitle")}</h1>
      {state === "working" ? <p aria-busy="true">{t("common.loading")}</p>
        : state === "done" ? <p role="status">{t("emailLinks.confirmed")}</p>
        : <p className="error" role="alert">{state}</p>}
      <p><Link to="/">{t("emailLinks.toHome")}</Link></p>
    </section>
  );
}

/** After a first single sign-on whose email matches a local account: a link went to that account's address. */
export function LinkAccountPage(): JSX.Element {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const [error, setError] = useState<string | undefined>(undefined);
  const continueAsNew = async (): Promise<void> => {
    try {
      const result = await postJson<{ returnTo: string }>("/api/auth/oidc-link/new", {});
      window.location.assign(result.returnTo);
    } catch (caught: unknown) {
      setError(errorText(caught));
    }
  };
  return (
    <section className="page narrow">
      <h1>{t("emailLinks.linkTitle")}</h1>
      <p role="status">{t("emailLinks.linkSent", { email: params.get("to") ?? "" })}</p>
      <p className="muted">{t("emailLinks.linkHelp")}</p>
      {error === undefined ? null : <p className="error" role="alert">{error}</p>}
      <button type="button" className="secondary" onClick={() => { void continueAsNew(); }}>{t("emailLinks.continueAsNew")}</button>
    </section>
  );
}

/** The emailed link: links the accounts and signs in (only in the browser that signed in). */
export function LinkAccountConfirmPage(): JSX.Element {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [error, setError] = useState<string | undefined>(undefined);
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) {
      return;
    }
    sent.current = true;
    postJson<{ returnTo: string }>("/api/auth/oidc-link/confirm", { token })
      .then((result) => { window.location.assign(result.returnTo); }, (caught: unknown) => { setError(errorText(caught)); });
  }, [token]);
  return (
    <section className="page narrow">
      <h1>{t("emailLinks.linkTitle")}</h1>
      {error === undefined ? <p aria-busy="true">{t("emailLinks.linking")}</p> : <p className="error" role="alert">{error}</p>}
      <p><Link to="/signin">{t("emailLinks.backToSignIn")}</Link></p>
    </section>
  );
}
