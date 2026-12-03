/**
 * Purpose: Sign-in page.
 * Responsibilities: Show provider buttons and the local form in sign-in order (from /api/auth/options), run the TOTP
 *                   step when the server asks for it, and show a sign-in error passed back as ?signin_error=<code>
 *                   or a "signed out" note (?signed_out). /signin?local always offers the local form: in single-sign-
 *                   on-only mode that's the administrators' break-glass way in.
 * Public APIs: LoginForm
 * Dependencies: ../ui/PasswordInput, ../api/http, ./types
 * Notes: The server decides who may sign in how (in single-sign-on-only mode it accepts local passwords from
 *        administrators only); this page only offers the methods.
 */
import { useEffect, useState, type JSX } from "react";
import type { TFunction } from "i18next";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { errorText, getJson, postJson } from "../api/http.js";
import type { LoginResult, Me, SignInOptions } from "./types.js";
import { PasswordInput } from "../ui/PasswordInput.js";
import { BrandMark } from "../shell/BrandMark.js";

const SIGNIN_ERRORS: Record<string, "signin.errorForbidden" | "signin.errorExpired"> = {
  forbidden: "signin.errorForbidden",
  unauthenticated: "signin.errorExpired",
};

function takeSignInError(t: TFunction): string | undefined {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("signin_error");
  if (code === null) {
    return undefined;
  }
  params.delete("signin_error");
  const rest = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${rest === "" ? "" : `?${rest}`}`);
  const key = SIGNIN_ERRORS[code];
  return t(key ?? "signin.errorSso");
}

/** True once, right after signing out (the provider sends people back to /signin?signed_out). */
function takeSignedOut(): boolean {
  const params = new URLSearchParams(window.location.search);
  if (!params.has("signed_out")) {
    return false;
  }
  params.delete("signed_out");
  const rest = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${rest === "" ? "" : `?${rest}`}`);
  return true;
}

type MethodGroup = { readonly kind: "providers"; readonly providers: readonly { readonly slug: string; readonly displayName: string }[] } | { readonly kind: "local" };

/**
 * Consecutive providers become one group of buttons; Local accounts is its own group, in its place in the order.
 * At /signin?local the local form is always there: first, when the mode would otherwise hide it.
 */
function groupsOf(options: SignInOptions, forceLocal: boolean): MethodGroup[] {
  const groups: MethodGroup[] = forceLocal && !options.methods.some((method) => method.kind === "local") ? [{ kind: "local" }] : [];
  for (const method of options.methods) {
    const last = groups.at(-1);
    if (method.kind === "local") {
      groups.push({ kind: "local" });
    } else if (last?.kind === "providers") {
      groups[groups.length - 1] = { kind: "providers", providers: [...last.providers, method] };
    } else {
      groups.push({ kind: "providers", providers: [method] });
    }
  }
  return groups;
}

export function LoginForm(props: { readonly onSignedIn: (me: Me) => void }): JSX.Element {
  const { t } = useTranslation();
  const [options, setOptions] = useState<SignInOptions | undefined>(undefined);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<string | undefined>(undefined);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | undefined>(() => takeSignInError(t));
  const [signedOut] = useState(takeSignedOut);
  /** /signin?local: the break-glass page, which always offers the local form. */
  const [forceLocal] = useState(() => new URLSearchParams(window.location.search).has("local"));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getJson<SignInOptions>("/api/auth/options").then(setOptions, () => { setOptions({ mode: "local", localLogin: true, providers: [], methods: [{ kind: "local" }], automatic: false, passwordReset: false }); });
  }, []);

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (caught: unknown) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  const signIn = (): Promise<void> => run(async () => {
    const result = await postJson<LoginResult>("/api/auth/login", { username, password });
    if ("mfaRequired" in result) {
      setChallenge(result.challenge);
      return;
    }
    props.onSignedIn(result);
  });

  const verify = (): Promise<void> => run(async () => {
    props.onSignedIn(await postJson<Me>("/api/auth/login/mfa", { challenge, code }));
  });

  if (options === undefined) {
    return <div className="center" aria-busy="true" />;
  }
  const alert = error === undefined ? null : <p className="error" role="alert">{error}</p>;

  if (challenge !== undefined) {
    return (
      <div className="center">
        <form className="card" onSubmit={(event) => { event.preventDefault(); void verify(); }}>
          <h1>{t("signin.mfaTitle")}</h1>
          <p className="muted">{t("signin.mfaHint")}</p>
          <label htmlFor="code">{t("signin.code")}</label>
          <input id="code" type="text" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => { setCode(event.target.value); }} />
          {alert}
          <div className="row">
            <button type="submit" disabled={busy || code.trim() === ""}>{t("signin.verify")}</button>
            <button type="button" className="secondary" onClick={() => { setChallenge(undefined); setCode(""); }}>{t("signin.back")}</button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="center">
      <div className="card">
        <div className="signin-brand"><BrandMark size="large" /></div>
        <h1>{t("signin.title")}</h1>
        {signedOut ? <p className="muted" role="status">{t("signin.signedOut")}</p> : null}
        {forceLocal && !options.localLogin ? <p className="info">{t("signin.adminsOnly")}</p> : null}
        {groupsOf(options, forceLocal).map((group, index) => (
          group.kind === "providers" ? (
            <div key={`providers-${String(index)}`}>
              {index === 0 ? null : <p className="muted divider">{t("signin.orProviders")}</p>}
              <div className="stack" aria-label={t("signin.singleSignOn")}>
                {group.providers.map((provider) => (
                  <a key={provider.slug} className="button" href={`/api/auth/oidc/${encodeURIComponent(provider.slug)}/start?returnTo=${encodeURIComponent(window.location.pathname)}`}>
                    {t("signin.withProvider", { provider: provider.displayName })}
                  </a>
                ))}
              </div>
            </div>
          ) : (
            <form key="local" onSubmit={(event) => { event.preventDefault(); void signIn(); }}>
              {index === 0 ? null : <p className="muted divider">{t("signin.orLocal")}</p>}
              <label htmlFor="username">{t("signin.username")}</label>
              <input id="username" type="text" autoComplete="username" value={username} onChange={(event) => { setUsername(event.target.value); }} />
              <label htmlFor="password">{t("signin.password")}</label>
              <PasswordInput id="password" autoComplete="current-password" value={password} onChange={setPassword} />
              {alert}
              <button type="submit" disabled={busy || username === "" || password === ""}>{t("signin.submit")}</button>
              {options.passwordReset ? <p><Link to="/forgot-password">{t("signin.forgot")}</Link></p> : null}
            </form>
          )
        ))}
        {options.localLogin || forceLocal ? null : alert}
      </div>
    </div>
  );
}
