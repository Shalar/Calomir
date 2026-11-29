/**
 * Purpose: Setup wizard step for the first administrator's two-factor sign-in.
 * Responsibilities: Offer to set up an authenticator app now (required when the policy says so), show the QR
 *                   code with the secret on request, and confirm a code with the server.
 * Public APIs: MfaStep, mfaStepReady
 * Dependencies: ../app/QrCode, ./setup-api, ./wizard-state
 * Notes: The server holds the secret in memory until Finish. Changing the username after enrolling starts over,
 *        so the app's label matches. Without a password (single-user mode) there's nothing to protect here.
 */
import { useState, type JSX } from "react";
import { ApiError } from "../api/http.js";
import { QrCode } from "../app/QrCode.js";
import type { SetupApi } from "./setup-api.js";
import type { MfaDraft } from "./wizard-state.js";

export function mfaStepReady(mfa: MfaDraft, required: boolean, hasPassword: boolean): boolean {
  if (!hasPassword) {
    return true;
  }
  return required || mfa.wanted ? mfa.confirmed : true;
}

interface Props {
  readonly api: SetupApi;
  readonly mfa: MfaDraft;
  readonly username: string;
  readonly required: boolean;
  readonly hasPassword: boolean;
  readonly onChange: (mfa: MfaDraft) => void;
}

export function MfaStep(props: Props): JSX.Element {
  const { mfa, onChange } = props;
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const wanted = props.required || mfa.wanted;

  const act = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (caught: unknown) {
      setError(caught instanceof ApiError ? caught.message : "Couldn't reach the server.");
    } finally {
      setBusy(false);
    }
  };

  const start = (): Promise<void> => act(async () => {
    const enrollment = await props.api.startMfa(props.username.trim());
    onChange({ wanted: true, enrollment: { ...enrollment, username: props.username.trim() }, confirmed: false });
    setCode("");
  });

  if (!props.hasPassword) {
    return (
      <>
        <h2>Two-factor sign-in</h2>
        <p className="muted">The administrator has no password (single-user mode), so there's no sign-in to add a second factor to. Continue.</p>
      </>
    );
  }

  return (
    <>
      <h2>Two-factor sign-in</h2>
      {props.required
        ? <p className="info">The password policy you chose requires two-factor sign-in, so set it up now with an authenticator app (such as Aegis, 2FAS, Google Authenticator or a password manager).</p>
        : <p>Protect the administrator with a code from an authenticator app (such as Aegis, 2FAS, Google Authenticator or a password manager) as well as the password. Recommended; you can also do it later from the account menu → Security.</p>}
      {props.required ? null : (
        <fieldset className="choice">
          <legend>Set up two-factor sign-in now?</legend>
          <label className="choice-option"><input type="radio" name="mfa-wanted" checked={mfa.wanted} onChange={() => { onChange({ ...mfa, wanted: true }); }} /> <span>Yes, set it up now</span></label>
          <label className="choice-option"><input type="radio" name="mfa-wanted" checked={!mfa.wanted} onChange={() => { onChange({ ...mfa, wanted: false }); }} /> <span>Not now</span></label>
        </fieldset>
      )}
      {!wanted ? null : mfa.confirmed ? (
        <div className="info" role="status">
          <p><i className="fa-solid fa-circle-check" aria-hidden="true" /> Your authenticator app is confirmed. Recovery codes are shown when setup finishes.</p>
          <button type="button" className="secondary" disabled={busy} onClick={() => { void start(); }}>Start over with a new code</button>
        </div>
      ) : mfa.enrollment === undefined ? (
        <button type="button" disabled={busy} onClick={() => { void start(); }}>Show the QR code</button>
      ) : (
        <>
          <p>Scan this code with your authenticator app, then enter the 6-digit code it shows.</p>
          <QrCode value={mfa.enrollment.otpauthUri} label="QR code for your authenticator app" />
          <details className="mfa-manual">
            <summary>Can't scan it? Show the secret</summary>
            <p>Secret to type into the app: <code>{mfa.enrollment.secret}</code></p>
            <label htmlFor="otpauth">Setup link (otpauth URI)</label>
            <input id="otpauth" type="text" readOnly value={mfa.enrollment.otpauthUri} />
          </details>
          <form className="row" onSubmit={(event) => {
            event.preventDefault();
            void act(async () => {
              await props.api.verifyMfa(code);
              onChange({ ...mfa, wanted: true, confirmed: true });
            });
          }}>
            <input aria-label="Code from your authenticator app" type="text" inputMode="numeric" autoComplete="one-time-code" placeholder="123456" value={code} onChange={(event) => { setCode(event.target.value); }} />
            <button type="submit" disabled={busy || code.trim() === ""}>Confirm</button>
          </form>
        </>
      )}
      {error === undefined ? null : <p className="error" role="alert">{error}</p>}
    </>
  );
}
