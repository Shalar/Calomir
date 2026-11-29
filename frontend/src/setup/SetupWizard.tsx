/**
 * Purpose: The setup wizard: database, password policy, administrator, two-factor sign-in, review.
 * Responsibilities: Hold every step's entries (so Back and Next keep them, and non-secret ones survive a
 *                   reload), show a step tracker, allow Next only when the step is complete, and save it all
 *                   with one call at the end.
 * Public APIs: SetupWizard
 * Dependencies: ./wizard-state, ./DatabaseStep, ./PolicyStep, ./AdminStep, ./MfaStep, ./ReviewStep, ./setup-api
 * Notes: Nothing is written until Finish, so going back to change the database leaves nothing behind. The
 *        server checks everything again then; what it refuses is shown on the Review step.
 */
import { useEffect, useState, type JSX } from "react";
import { ApiError } from "../api/http.js";
import { AdminStep, adminStepReady } from "./AdminStep.js";
import { DatabaseStep, databaseStepReady } from "./DatabaseStep.js";
import { MfaStep, mfaStepReady } from "./MfaStep.js";
import { PolicyStep } from "./PolicyStep.js";
import { ReviewStep, SetupDone } from "./ReviewStep.js";
import type { FinishResult, SetupApi, SetupStatus } from "./setup-api.js";
import { clearDraft, currentDatabaseUrl, initialWizardState, restoreDraft, saveDraft, WIZARD_STEPS, type AdminDraft, type WizardState, type WizardStep } from "./wizard-state.js";

interface Props {
  readonly api: SetupApi;
  readonly status: SetupStatus;
  /** Reloads the server's status (after reusing a database whose setup never finished). */
  readonly onStatusChanged: () => Promise<void>;
  readonly onComplete: () => void;
}

const indexOf = (step: WizardStep): number => WIZARD_STEPS.findIndex((entry) => entry.id === step);

export function SetupWizard(props: Props): JSX.Element {
  const { api, status } = props;
  const [passwordValid, setPasswordValid] = useState(false);
  const [state, setState] = useState<WizardState>(() => restoreDraft(initialWizardState(status)));
  const [busy, setBusy] = useState(false);
  const [issues, setIssues] = useState<readonly string[]>([]);
  const [done, setDone] = useState<FinishResult | undefined>(undefined);

  useEffect(() => {
    if (done === undefined) {
      saveDraft(state);
    }
  }, [state, done]);

  const hasPassword = state.admin.password !== "";
  const ready: Record<WizardStep, boolean> = {
    database: databaseStepReady(state, status),
    policy: true,
    admin: adminStepReady(state.admin, passwordValid, status.passwordOptional),
    mfa: mfaStepReady(state.mfa, state.policy.requireMfa, hasPassword),
    review: true,
  };
  /** A step can be opened once every step before it is complete. */
  const reachable = (step: WizardStep): boolean => WIZARD_STEPS.slice(0, indexOf(step)).every((entry) => ready[entry.id]);

  // A restored draft may point past a step that needs entering again (passwords aren't kept, tests aren't).
  const step = reachable(state.step) ? state.step : WIZARD_STEPS.find((entry) => !ready[entry.id])?.id ?? "database";
  const position = indexOf(step);

  const go = (next: WizardStep): void => {
    setIssues([]);
    setState({ ...state, step: next });
  };

  const setAdmin = (admin: AdminDraft): void => {
    // A new username means the authenticator app's label is wrong: enrol again.
    const stale = state.mfa.enrollment !== undefined && state.mfa.enrollment.username !== admin.username.trim();
    setState({ ...state, admin, mfa: stale ? { ...state.mfa, enrollment: undefined, confirmed: false } : state.mfa });
  };

  const finish = async (): Promise<void> => {
    setBusy(true);
    setIssues([]);
    try {
      const admin = state.admin;
      const result = await api.finish({
        ...(status.step === "admin" ? {} : { database: { url: currentDatabaseUrl(state, status), acknowledgeForeignTables: state.acknowledgedForeignTables } }),
        policy: state.policy,
        admin: {
          username: admin.username.trim(),
          ...(admin.displayName.trim() === "" ? {} : { displayName: admin.displayName.trim() }),
          ...(admin.email.trim() === "" ? {} : { email: admin.email.trim() }),
          ...(admin.password === "" ? {} : { password: admin.password }),
        },
        mfa: hasPassword && (state.policy.requireMfa || state.mfa.wanted),
      });
      clearDraft();
      setDone(result);
    } catch (caught: unknown) {
      setIssues(caught instanceof ApiError ? [caught.message, ...caught.issues] : ["Couldn't reach the server."]);
    } finally {
      setBusy(false);
    }
  };

  const useExisting = async (url: string): Promise<void> => {
    const result = await api.applyDatabase(url, true);
    if (result.step === "complete") {
      clearDraft();
      setDone({ alreadySetUp: true, recoveryCodes: [] });
      return;
    }
    await props.onStatusChanged();
    setState({ ...state, step: "policy" });
  };

  if (done !== undefined) {
    return <SetupDone alreadySetUp={done.alreadySetUp} recoveryCodes={done.recoveryCodes} onContinue={props.onComplete} />;
  }

  return (
    <main className="center">
      <div className="card wizard">
        <h1>Set up Calomir</h1>
        <ol className="step-tracker" aria-label="Setup steps">
          {WIZARD_STEPS.map((entry, index) => (
            <li key={entry.id} className={index < position ? "done" : index === position ? "current" : ""}>
              <button type="button" className="link" aria-current={index === position ? "step" : undefined} disabled={index === position || !reachable(entry.id)} onClick={() => { go(entry.id); }}>
                <span className="step-number">{index < position && ready[entry.id] ? <i className="fa-solid fa-check" aria-hidden="true" /> : index + 1}</span> {entry.label}
              </button>
            </li>
          ))}
        </ol>
        <section aria-label={WIZARD_STEPS[position]?.label}>
          {step === "database" ? <DatabaseStep api={api} status={status} state={state} onChange={setState} onUseExisting={useExisting} />
            : step === "policy" ? <PolicyStep policy={state.policy} recommended={status.recommendedPolicy} onChange={(policy) => {
              // The password has to be checked against the new policy: revisit the administrator step.
              setPasswordValid(false);
              setState({ ...state, policy });
            }} />
            : step === "admin" ? <AdminStep admin={state.admin} policy={state.policy} passwordOptional={status.passwordOptional} onChange={setAdmin} onPasswordValidity={setPasswordValid} />
            : step === "mfa" ? <MfaStep api={api} mfa={state.mfa} username={state.admin.username} required={state.policy.requireMfa} hasPassword={hasPassword} onChange={(mfa) => { setState({ ...state, mfa }); }} />
            : <ReviewStep state={state} status={status} issues={issues} onEdit={go} />}
        </section>
        <nav className="wizard-nav" aria-label="Setup navigation">
          <button type="button" className="secondary" disabled={position === 0 || busy} onClick={() => { go(WIZARD_STEPS[position - 1]?.id ?? "database"); }}>Back</button>
          {step === "review"
            ? <button type="button" disabled={busy || !WIZARD_STEPS.every((entry) => ready[entry.id])} onClick={() => { void finish(); }}>{busy ? "Setting up…" : "Finish setup"}</button>
            : <button type="button" disabled={!ready[step]} onClick={() => { go(WIZARD_STEPS[position + 1]?.id ?? "review"); }}>Next</button>}
        </nav>
      </div>
    </main>
  );
}
