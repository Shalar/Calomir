/**
 * Purpose: Admin page for instance-wide sign-in settings.
 * Responsibilities: Choose the identity mode (local, combined, IdP only) and edit the local password policy.
 * Public APIs: SettingsPage
 * Dependencies: ../api/http, ./use-resource, ../app/types
 * Notes: The server refuses IdP-only unless you're signed in through a provider (or a recovery link), and
 *        switching to it signs out every local session. If the IdP breaks, `node dist/server/cli.js recover`
 *        on the host issues a one-time admin link.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { getJson, putJson } from "../api/http.js";
import type { IdentityMode, PasswordPolicy } from "../app/types.js";
import { useResource } from "./use-resource.js";

const MODES: readonly { readonly value: IdentityMode; readonly label: string; readonly help: string }[] = [
  { value: "local", label: "Local accounts only", help: "Single sign-on is off." },
  { value: "combined", label: "Local accounts and single sign-on", help: "Both sign-in methods work." },
  { value: "idp", label: "Single sign-on only", help: "Local passwords stop working; local sessions are signed out." },
];

async function loadAll(): Promise<{ mode: IdentityMode; policy: PasswordPolicy }> {
  const [mode, policy] = await Promise.all([getJson<{ mode: IdentityMode }>("/api/admin/identity-mode"), getJson<PasswordPolicy>("/api/admin/password-policy")]);
  return { mode: mode.mode, policy };
}

export function SettingsPage(): JSX.Element {
  const resource = useResource(useCallback(loadAll, []));
  const [policy, setPolicy] = useState<PasswordPolicy | undefined>(undefined);
  const [saved, setSaved] = useState(false);
  useEffect(() => { setPolicy(resource.data?.policy); }, [resource.data]);

  const flag = (field: Exclude<keyof PasswordPolicy, "minLength">, label: string): JSX.Element | null => policy === undefined ? null : (
    <label className="inline"><input type="checkbox" checked={policy[field]} onChange={(event) => { setPolicy({ ...policy, [field]: event.target.checked }); }} /> {label}</label>
  );

  return (
    <section className="page">
      <h1>Settings</h1>
      {resource.error === undefined ? null : <p className="error" role="alert">{resource.error}</p>}
      <article className="card wide" aria-label="Identity mode">
        <h2>How people sign in</h2>
        {MODES.map((mode) => (
          <label key={mode.value} className="inline">
            <input type="radio" name="identity-mode" checked={resource.data?.mode === mode.value} onChange={() => { void resource.act(() => putJson("/api/admin/identity-mode", { mode: mode.value })); }} />
            {" "}{mode.label} <span className="muted">— {mode.help}</span>
          </label>
        ))}
      </article>
      {policy === undefined ? null : (
        <form className="card wide" aria-label="Password policy" onSubmit={(event) => {
          event.preventDefault();
          setSaved(false);
          void resource.act(() => putJson("/api/admin/password-policy", policy)).then(setSaved);
        }}>
          <h2>Password policy (local accounts)</h2>
          <label htmlFor="min-length">Minimum length</label>
          <input id="min-length" type="number" min={8} max={128} value={policy.minLength} onChange={(event) => { setPolicy({ ...policy, minLength: Number(event.target.value) }); }} />
          {flag("requireUppercase", "Require an uppercase letter")}
          {flag("requireLowercase", "Require a lowercase letter")}
          {flag("requireDigit", "Require a digit")}
          {flag("requireSymbol", "Require a symbol")}
          {flag("disallowUsername", "Must not contain the username")}
          <div className="row"><button type="submit">Save policy</button>{saved ? <span role="status" className="muted">Saved.</span> : null}</div>
        </form>
      )}
    </section>
  );
}
