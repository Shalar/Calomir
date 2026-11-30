/**
 * Purpose: The setup wizard's last step before saving, and the screen after it.
 * Responsibilities: ReviewStep summarizes every choice with a link back to change it, and shows what the
 *                   server refused at Finish; SetupDone confirms the result and shows recovery codes once.
 * Public APIs: ReviewStep, SetupDone
 * Dependencies: ./database-url, ./wizard-state, ../ui/PolicyFields
 * Notes: Passwords are never shown.
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { describePolicy } from "../ui/PolicyFields.js";
import { maskDatabaseUrl } from "./database-url.js";
import type { SetupStatus } from "./setup-api.js";
import { currentDatabaseUrl, type WizardState, type WizardStep } from "./wizard-state.js";

interface ReviewProps {
  readonly state: WizardState;
  readonly status: SetupStatus;
  readonly issues: readonly string[];
  readonly onEdit: (step: WizardStep) => void;
}

export function ReviewStep(props: ReviewProps): JSX.Element {
  const { t } = useTranslation();
  const { state, status } = props;
  const database = status.step === "admin" ? "Already chosen earlier"
    : status.usesEnvironmentUrl ? "From DATABASE_URL"
    : maskDatabaseUrl(currentDatabaseUrl(state, status));
  const mfa = state.admin.password === "" ? "Not available without a password"
    : state.policy.requireMfa || state.mfa.wanted ? (state.mfa.confirmed ? "Set up" : "Not confirmed yet") : "Not now";
  const rows: readonly { readonly step: WizardStep; readonly label: string; readonly value: string }[] = [
    { step: "database", label: "Database", value: database },
    { step: "policy", label: "Password policy", value: describePolicy(state.policy, t) },
    { step: "admin", label: "Administrator", value: [state.admin.username.trim(), state.admin.displayName.trim(), state.admin.email.trim()].filter((part) => part !== "").join(" · ") },
    { step: "admin", label: "Password", value: state.admin.password === "" ? "None (single-user mode)" : "Set" },
    { step: "mfa", label: "Two-factor sign-in", value: mfa },
  ];
  return (
    <>
      <h2>Review</h2>
      <p>Nothing has been saved yet. Check your choices, then finish to create the dashboard.</p>
      <dl className="review">
        {rows.map((row) => (
          <div key={row.label}>
            <dt>{row.label}</dt>
            <dd><span>{row.value}</span> {status.step === "admin" && row.step === "database" ? null : <button type="button" className="link" onClick={() => { props.onEdit(row.step); }}>Change</button>}</dd>
          </div>
        ))}
      </dl>
      {props.issues.length === 0 ? null : <ul className="error" role="alert">{props.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
    </>
  );
}

export function SetupDone(props: { readonly alreadySetUp: boolean; readonly recoveryCodes: readonly string[]; readonly onContinue: () => void }): JSX.Element {
  return (
    <main className="center">
      <div className="card wizard">
        <h1>{props.alreadySetUp ? "Using the existing installation" : "Setup complete"}</h1>
        {props.alreadySetUp
          ? <p>That database already had a dashboard with an administrator, so it's used as it is. Sign in with one of its existing accounts.</p>
          : <p>The dashboard is ready. Sign in with the administrator account you just created.</p>}
        {props.recoveryCodes.length === 0 ? null : (
          <div className="warning">
            <p><strong>Save these recovery codes now.</strong> Each one signs you in once if you lose your authenticator app. They won't be shown again.</p>
            <ul className="codes">{props.recoveryCodes.map((code) => <li key={code}><code>{code}</code></li>)}</ul>
          </div>
        )}
        <button type="button" onClick={props.onContinue}>{props.recoveryCodes.length === 0 ? "Continue to sign in" : "I've saved them: continue to sign in"}</button>
      </div>
    </main>
  );
}
