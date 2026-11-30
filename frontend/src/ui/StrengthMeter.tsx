/**
 * Purpose: Shows how hard a password is to guess while it's typed.
 * Responsibilities: Score the password with the same checker the server uses (loaded on demand, since its
 *                   word lists are large), show a five-step bar with a label, the required level if any,
 *                   and the checker's warning.
 * Public APIs: StrengthMeter
 * Dependencies: react, ../../../src/auth/password-strength (dynamic import)
 * Notes: Feedback only; the server decides. Level names are translated; the checker's own warning is English. Scores are debounced slightly so typing stays smooth.
 */
import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState, type JSX } from "react";

interface Checker {
  check: (password: string, inputs: readonly string[]) => { score: number; warning: string | null };
}

let loading: Promise<{ checker: Checker }> | undefined;
function loadChecker(): Promise<{ checker: Checker }> {
  loading ??= import("../../../src/auth/password-strength.js").then((module) => ({ checker: new module.PasswordStrength() }));
  return loading;
}

interface Props {
  readonly password: string;
  /** Username, display name: easy guesses. */
  readonly userInputs?: readonly string[];
  /** Required score (1–4), shown as a goal; 0 or undefined for none. */
  readonly required?: number;
  /** Told each new score (undefined while empty), e.g. to enable a Next button. */
  readonly onScore?: ((score: number | undefined) => void) | undefined;
}

export function StrengthMeter(props: Props): JSX.Element | null {
  const { t } = useTranslation();
  const [result, setResult] = useState<{ score: number; warning: string | null; required: number | undefined } | undefined>(undefined);
  const inputs = (props.userInputs ?? []).join("\u0000");
  const onScore = useRef(props.onScore);
  onScore.current = props.onScore;

  useEffect(() => {
    if (props.password === "") {
      setResult(undefined);
      onScore.current?.(undefined);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void loadChecker().then(({ checker }) => {
        if (!cancelled) {
          const scored = checker.check(props.password, inputs === "" ? [] : inputs.split("\u0000"));
          onScore.current?.(scored.score);
          setResult({ score: scored.score, warning: scored.warning, required: props.required === undefined || props.required === 0 ? undefined : props.required });
        }
      });
    }, 150);
    return (): void => { cancelled = true; clearTimeout(timer); };
  }, [props.password, inputs, props.required]);

  if (result === undefined) {
    return props.required === undefined || props.required === 0 ? null : <p className="muted strength-goal">{t("password.strengthGoal")}</p>;
  }
  const enough = props.required === undefined || result.score >= props.required;
  const strengthName = (score: number): string => t(`password.strengthNames.${String(Math.max(0, Math.min(4, score))) as "0"}`);
  return (
    <div className="strength" aria-live="polite">
      <div className={`strength-bar score-${String(result.score)}`} role="meter" aria-label={t("password.strengthLabel")} aria-valuemin={0} aria-valuemax={4} aria-valuenow={result.score} aria-valuetext={strengthName(result.score)}>
        {[0, 1, 2, 3].map((step) => <span key={step} className={step < Math.max(1, result.score) ? "filled" : ""} />)}
      </div>
      <p className={enough ? "muted" : "error"}>
        {t("password.strength")} <strong>{strengthName(result.score)}</strong>
        {result.required === undefined ? "" : ` ${t(enough ? "password.needsOk" : "password.needs", { level: strengthName(result.required) })}`}
        {result.warning === null ? "" : `. ${result.warning}`}
      </p>
    </div>
  );
}
