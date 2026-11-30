/**
 * Purpose: Settings → System → Sign-in: how people sign in, and the default password policy.
 * Responsibilities: Choose the identity mode (local, combined, single sign-on only; the last asks first, since it
 *                   signs out local sessions) and edit the default password policy for local accounts.
 * Public APIs: SignInPage
 * Dependencies: react, react-i18next, ../api/http, ./use-resource, ../app/types, ../ui (PolicyFields, SaveStatus,
 *               ConfirmDialog)
 * Notes: The server refuses single sign-on only unless you're signed in through a provider (or a recovery link). If
 *        the provider breaks, `node dist/server/cli.js recover` on the host issues a one-time admin link.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { getJson, putJson } from "../api/http.js";
import type { IdentityMode, PasswordPolicy } from "../app/types.js";
import { ConfirmDialog } from "../ui/ConfirmDialog.js";
import { PolicyFields } from "../ui/PolicyFields.js";
import { SaveStatus } from "../ui/SaveStatus.js";
import { useResource } from "./use-resource.js";

const MODES: readonly IdentityMode[] = ["local", "combined", "idp"];

async function loadAll(): Promise<{ mode: IdentityMode; policy: PasswordPolicy }> {
  const [mode, policy] = await Promise.all([getJson<{ mode: IdentityMode }>("/api/admin/identity-mode"), getJson<PasswordPolicy>("/api/admin/password-policy")]);
  return { mode: mode.mode, policy };
}

export function SignInPage(): JSX.Element {
  const { t } = useTranslation();
  const resource = useResource(useCallback(loadAll, []));
  const [policy, setPolicy] = useState<PasswordPolicy | undefined>(undefined);
  const [saved, setSaved] = useState(false);
  const [confirmIdp, setConfirmIdp] = useState(false);
  const [confirmError, setConfirmError] = useState<string | undefined>(undefined);
  useEffect(() => { setPolicy(resource.data?.policy); }, [resource.data]);
  const setMode = (mode: IdentityMode): void => {
    if (mode === "idp") {
      setConfirmIdp(true);
      return;
    }
    void resource.act(() => putJson("/api/admin/identity-mode", { mode }));
  };

  return (
    <section className="page">
      <h1>{t("settings.pages.signIn")}</h1>
      {resource.error === undefined ? null : <p className="error" role="alert">{resource.error}</p>}
      <article className="card wide" aria-label={t("settings.signIn.modeTitle")}>
        <h2>{t("settings.signIn.modeTitle")}</h2>
        <div className="radio-list" role="radiogroup" aria-label={t("settings.signIn.modeTitle")}>
          {MODES.map((mode) => (
            <label key={mode}>
              <input type="radio" name="identity-mode" checked={resource.data?.mode === mode} onChange={() => { setMode(mode); }} />
              <span>{t(`settings.signIn.modes.${mode}`)}<span className="muted choice-help">{t(`settings.signIn.modeHelp.${mode}`)}</span></span>
            </label>
          ))}
        </div>
      </article>
      {policy === undefined ? null : (
        <form className="card wide" aria-label={t("settings.signIn.policyTitle")} onSubmit={(event) => {
          event.preventDefault();
          setSaved(false);
          void resource.act(() => putJson("/api/admin/password-policy", policy)).then(setSaved);
        }}>
          <h2>{t("settings.signIn.policyTitle")}</h2>
          <p className="muted">{t("settings.signIn.policyHelp")}</p>
          <PolicyFields idPrefix="default-policy" policy={policy} onChange={(next) => { setPolicy(next); setSaved(false); }} />
          <div className="row"><button type="submit">{t("common.save")}</button><SaveStatus shown={saved} /></div>
        </form>
      )}
      {confirmIdp ? (
        <ConfirmDialog title={t("settings.signIn.idpTitle")} message={t("settings.signIn.idpText")} confirmLabel={t("settings.signIn.idpConfirm")} error={confirmError}
          onCancel={() => { setConfirmIdp(false); setConfirmError(undefined); }}
          onConfirm={async () => {
            const failed = await resource.attempt(() => putJson("/api/admin/identity-mode", { mode: "idp" }));
            setConfirmError(failed);
            if (failed === undefined) {
              setConfirmIdp(false);
            }
            return failed === undefined;
          }} />
      ) : null}
    </section>
  );
}
