/**
 * Purpose: Shows how hard a password is to guess while it's typed.
 * Responsibilities: Score the password with the same checker the server uses (loaded on demand, since its
 *                   word lists are large), show a five-step bar with a label, the required level if any,
 *                   and the checker's warning.
 * Public APIs: StrengthMeter
 * Dependencies: react, ../../../src/auth/password-strength (dynamic import)
 * Notes: Feedback only; the server decides. Scores are debounced slightly so typing stays smooth.
 */
import { useEffect, useRef, useState, type JSX } from "react";

interface Checker {
  check: (password: string, inputs: readonly string[]) => { score: number; warning: string | null };
}

let loading: Promise<{ checker: Checker; labels: readonly string[] }> | undefined;
function loadChecker(): Promise<{ checker: Checker; labels: readonly string[] }> {
  loading ??= import("../../../src/auth/password-strength.js").then((module) => ({ checker: new module.PasswordStrength(), labels: module.STRENGTH_LABELS }));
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
  const [result, setResult] = useState<{ score: number; label: string; warning: string | null; requiredLabel: string | undefined } | undefined>(undefined);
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
      void loadChecker().then(({ checker, labels }) => {
        if (!cancelled) {
          const scored = checker.check(props.password, inputs === "" ? [] : inputs.split("\u0000"));
          onScore.current?.(scored.score);
          setResult({ score: scored.score, label: labels[scored.score] ?? "", warning: scored.warning, requiredLabel: props.required === undefined || props.required === 0 ? undefined : labels[props.required] });
        }
      });
    }, 150);
    return (): void => { cancelled = true; clearTimeout(timer); };
  }, [props.password, inputs, props.required]);

  if (result === undefined) {
    return props.required === undefined || props.required === 0 ? null : <p className="muted strength-goal">Must be rated at least as strong as the policy requires.</p>;
  }
  const enough = props.required === undefined || result.score >= props.required;
  return (
    <div className="strength" aria-live="polite">
      <div className={`strength-bar score-${String(result.score)}`} role="meter" aria-label="Password strength" aria-valuemin={0} aria-valuemax={4} aria-valuenow={result.score} aria-valuetext={result.label}>
        {[0, 1, 2, 3].map((step) => <span key={step} className={step < Math.max(1, result.score) ? "filled" : ""} />)}
      </div>
      <p className={enough ? "muted" : "error"}>
        Strength: <strong>{result.label}</strong>
        {result.requiredLabel === undefined ? "" : enough ? ` (needs ${result.requiredLabel} or better: OK)` : ` (needs ${result.requiredLabel} or better)`}
        {result.warning === null ? "" : `. ${result.warning}`}
      </p>
    </div>
  );
}
