/**
 * Purpose: Sign-in page.
 * Responsibilities: Show provider buttons and/or the local form from /api/auth/options, run the TOTP step when
 *                   the server asks for it, and show a sign-in error passed back as ?signin_error=<code>.
 * Public APIs: LoginForm
 * Dependencies: ../ui/PasswordInput, ../api/http, ./types
 * Notes: The server decides which methods are allowed; this only shows what /api/auth/options returns.
 */
import { useEffect, useState, type JSX } from "react";
import { errorText, getJson, postJson } from "../api/http.js";
import type { LoginResult, Me, SignInOptions } from "./types.js";
import { PasswordInput } from "../ui/PasswordInput.js";

const SIGNIN_ERRORS: Record<string, string> = {
  forbidden: "That sign-in method is turned off.",
  unauthenticated: "The sign-in attempt expired or was started in another browser. Try again.",
};

function takeSignInError(): string | undefined {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("signin_error");
  if (code === null) {
    return undefined;
  }
  params.delete("signin_error");
  const rest = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${rest === "" ? "" : `?${rest}`}`);
  return SIGNIN_ERRORS[code] ?? "Single sign-on failed. Try again, or ask an administrator to check the provider settings.";
}

export function LoginForm(props: { readonly onSignedIn: (me: Me) => void }): JSX.Element {
  const [options, setOptions] = useState<SignInOptions | undefined>(undefined);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<string | undefined>(undefined);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | undefined>(takeSignInError);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getJson<SignInOptions>("/api/auth/options").then(setOptions, () => { setOptions({ mode: "local", localLogin: true, providers: [] }); });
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
          <h1>Two-factor code</h1>
          <p className="muted">Enter the 6-digit code from your authenticator app, or one of your recovery codes.</p>
          <label htmlFor="code">Code</label>
          <input id="code" type="text" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => { setCode(event.target.value); }} />
          {alert}
          <div className="row">
            <button type="submit" disabled={busy || code.trim() === ""}>Verify</button>
            <button type="button" className="secondary" onClick={() => { setChallenge(undefined); setCode(""); }}>Back</button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="center">
      <div className="card">
        <h1>Sign in</h1>
        {options.providers.length === 0 ? null : (
          <div className="stack" aria-label="Single sign-on">
            {options.providers.map((provider) => (
              <a key={provider.slug} className="button" href={`/api/auth/oidc/${encodeURIComponent(provider.slug)}/start?returnTo=${encodeURIComponent(window.location.pathname)}`}>
                Sign in with {provider.displayName}
              </a>
            ))}
          </div>
        )}
        {!options.localLogin ? alert : (
          <form onSubmit={(event) => { event.preventDefault(); void signIn(); }}>
            {options.providers.length === 0 ? null : <p className="muted divider">or with a local account</p>}
            <label htmlFor="username">Username</label>
            <input id="username" type="text" autoComplete="username" value={username} onChange={(event) => { setUsername(event.target.value); }} />
            <label htmlFor="password">Password</label>
            <PasswordInput id="password" autoComplete="current-password" value={password} onChange={setPassword} />
            {alert}
            <button type="submit" disabled={busy || username === "" || password === ""}>Sign in</button>
          </form>
        )}
      </div>
    </div>
  );
}
