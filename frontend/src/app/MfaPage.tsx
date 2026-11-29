/**
 * Purpose: The signed-in user's two-factor (TOTP) settings.
 * Responsibilities: Show status, enrol (QR code, with the secret and setup link on request), confirm with a code and show the recovery
 *                   codes once, and turn MFA off with a code.
 * Public APIs: MfaPage
 * Dependencies: ../api/http, ./QrCode
 * Notes: The QR code is drawn in the browser; the secret never leaves this page apart from the enrolment
 *        response. People who can't scan can reveal the secret to type it in.
 *        IdP accounts get a conflict from the server: they use the IdP's own MFA.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { deleteJson, errorText, getJson, postJson } from "../api/http.js";
import { QrCode } from "./QrCode.js";

interface MfaStatus {
  readonly enabled: boolean;
  readonly pending: boolean;
  readonly recoveryCodesLeft: number;
}

export function MfaPage(): JSX.Element {
  const [status, setStatus] = useState<MfaStatus | undefined>(undefined);
  const [enrollment, setEnrollment] = useState<{ secret: string; otpauthUri: string } | undefined>(undefined);
  const [recoveryCodes, setRecoveryCodes] = useState<readonly string[]>([]);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);

  const load = useCallback(async (): Promise<void> => {
    setStatus(await getJson<MfaStatus>("/api/me/mfa"));
  }, []);
  useEffect(() => { void load().catch((caught: unknown) => { setError(errorText(caught)); }); }, [load]);

  const act = async (work: () => Promise<void>): Promise<void> => {
    setError(undefined);
    try {
      await work();
      setCode("");
      await load();
    } catch (caught: unknown) {
      setError(errorText(caught));
    }
  };

  if (status === undefined) {
    return <section className="page" aria-busy="true">{error === undefined ? null : <p className="error" role="alert">{error}</p>}</section>;
  }
  const codeInput = (
    <>
      <label htmlFor="mfa-code">Code from your authenticator app</label>
      <input id="mfa-code" type="text" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => { setCode(event.target.value); }} />
    </>
  );
  return (
    <section className="page">
      <h1>Two-factor sign-in</h1>
      {error === undefined ? null : <p className="error" role="alert">{error}</p>}
      {recoveryCodes.length === 0 ? null : (
        <div className="warning">
          <p><strong>Save these recovery codes now.</strong> Each works once if you lose your device. They won't be shown again.</p>
          <ul className="codes">{recoveryCodes.map((value) => <li key={value}><code>{value}</code></li>)}</ul>
        </div>
      )}
      {status.enabled ? (
        <>
          <p>Two-factor sign-in is on. Recovery codes left: {status.recoveryCodesLeft}.</p>
          {codeInput}
          <button type="button" className="secondary" disabled={code.trim() === ""} onClick={() => { void act(async () => { await deleteJson("/api/me/mfa", { code }); setRecoveryCodes([]); }); }}>Turn off</button>
        </>
      ) : enrollment === undefined ? (
        <>
          <p className="muted">Two-factor sign-in is off.</p>
          <button type="button" onClick={() => { void act(async () => { setEnrollment(await postJson("/api/me/mfa/enrollment", {})); }); }}>Set up an authenticator app</button>
        </>
      ) : (
        <>
          <p>Scan this code with your authenticator app, then enter the code it shows.</p>
          <QrCode value={enrollment.otpauthUri} label="QR code for your authenticator app" />
          <details className="mfa-manual">
            <summary>Can't scan it? Show the secret</summary>
            <p>Secret to type into the app: <code>{enrollment.secret}</code></p>
            <label htmlFor="otpauth">Setup link (otpauth URI)</label>
            <input id="otpauth" type="text" readOnly value={enrollment.otpauthUri} />
          </details>
          {codeInput}
          <button type="button" disabled={code.trim() === ""} onClick={() => {
            void act(async () => {
              const result = await postJson<{ recoveryCodes: string[] }>("/api/me/mfa/confirmation", { code });
              setRecoveryCodes(result.recoveryCodes);
              setEnrollment(undefined);
            });
          }}>Confirm</button>
        </>
      )}
    </section>
  );
}
