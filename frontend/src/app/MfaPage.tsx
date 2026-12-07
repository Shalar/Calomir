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
import { useTranslation } from "react-i18next";
import { deleteJson, errorText, getJson, postJson } from "../api/http.js";
import { QrCode } from "./QrCode.js";

interface MfaStatus {
  readonly enabled: boolean;
  readonly pending: boolean;
  readonly recoveryCodesLeft: number;
}

export function MfaPage(): JSX.Element {
  const { t } = useTranslation();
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
      <label htmlFor="mfa-code">{t("security.mfaCode")}</label>
      <input id="mfa-code" type="text" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => { setCode(event.target.value); }} />
    </>
  );
  return (
    <section className="page">
      <div className="card wide" aria-label={t("security.mfaTitle")}>
      <h2>{t("security.mfaTitle")}</h2>
      {error === undefined ? null : <p className="error" role="alert">{error}</p>}
      {recoveryCodes.length === 0 ? null : (
        <div className="warning">
          <p><strong>{t("security.saveCodesTitle")}</strong> {t("security.saveCodesText")}</p>
          <ul className="codes">{recoveryCodes.map((value) => <li key={value}><code>{value}</code></li>)}</ul>
        </div>
      )}
      {status.enabled ? (
        <>
          <p>{t("security.mfaOn", { count: status.recoveryCodesLeft })}</p>
          {codeInput}
          <button type="button" className="secondary" disabled={code.trim() === ""} onClick={() => { void act(async () => { await deleteJson("/api/me/mfa", { code }); setRecoveryCodes([]); }); }}>{t("security.turnOff")}</button>
        </>
      ) : enrollment === undefined ? (
        <>
          <p className="muted">{t("security.mfaOff")}</p>
          <button type="button" onClick={() => { void act(async () => { setEnrollment(await postJson("/api/me/mfa/enrollment", {})); }); }}>{t("security.setUp")}</button>
        </>
      ) : (
        <>
          <p>{t("security.scan")}</p>
          <QrCode value={enrollment.otpauthUri} label={t("security.qrLabel")} />
          <details className="mfa-manual">
            <summary>{t("security.showSecret")}</summary>
            <p>{t("security.secret")} <code>{enrollment.secret}</code></p>
            <label htmlFor="otpauth">{t("security.setupLink")}</label>
            <input id="otpauth" type="text" readOnly value={enrollment.otpauthUri} />
          </details>
          {codeInput}
          <button type="button" disabled={code.trim() === ""} onClick={() => {
            void act(async () => {
              const result = await postJson<{ recoveryCodes: string[] }>("/api/me/mfa/confirmation", { code });
              setRecoveryCodes(result.recoveryCodes);
              setEnrollment(undefined);
            });
          }}>{t("security.confirm")}</button>
        </>
      )}
      </div>
    </section>
  );
}
