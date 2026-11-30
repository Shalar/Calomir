/**
 * Purpose: A live checklist of the password rules that apply, plus the strength meter.
 * Responsibilities: Tick each rule (length, character counts, no username) as the password is typed, using
 *                   the same rule code as the server, and show strength against the required level.
 * Public APIs: PasswordRequirements
 * Dependencies: react, ../../../src/auth/password-rules, ../app/types, ./StrengthMeter
 * Notes: Feedback only; the server checks again when the password is submitted.
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { checkPasswordRules, MAX_PASSWORD_LENGTH, type PasswordRuleCheck } from "../../../src/auth/password-rules.js";
import type { PasswordPolicy } from "../app/types.js";
import { StrengthMeter } from "./StrengthMeter.js";

interface Props {
  readonly policy: PasswordPolicy;
  readonly password: string;
  readonly username: string;
  /** Other personal details (display name) that count as easy guesses. */
  readonly userInputs?: readonly string[];
  /** Told whether every rule and the strength requirement is met, as the password changes. */
  readonly onValidity?: (valid: boolean) => void;
}

export function PasswordRequirements(props: Props): JSX.Element {
  const { t } = useTranslation();
  const counts: Readonly<Record<PasswordRuleCheck["id"], number>> = {
    length: props.policy.minLength, maxLength: MAX_PASSWORD_LENGTH, uppercase: props.policy.minUppercase, lowercase: props.policy.minLowercase,
    digits: props.policy.minDigits, symbols: props.policy.minSymbols, username: 0,
  };
  const typed = props.password !== "";
  const rules = checkPasswordRules(props.policy, props.password, props.username);
  return (
    <div className="requirements">
      <ul aria-label={t("password.requirements")}>
        {rules.map((rule) => {
          const state = !typed ? "pending" : rule.met ? "met" : "unmet";
          return (
            <li key={rule.id} className={state}>
              <i className={`fa-solid ${state === "met" ? "fa-circle-check" : state === "unmet" ? "fa-circle-xmark" : "fa-circle"}`} aria-hidden="true" />
              {" "}{t(`password.rules.${rule.id}`, { count: counts[rule.id] })}
              <span className="sr-only">{state === "met" ? ` ${t("password.met")}` : state === "unmet" ? ` ${t("password.notMet")}` : ""}</span>
            </li>
          );
        })}
      </ul>
      <StrengthMeter password={props.password} userInputs={[props.username, ...(props.userInputs ?? [])]} required={props.policy.minStrength}
        onScore={props.onValidity === undefined ? undefined : (score): void => {
          props.onValidity?.(typed && rules.every((rule) => rule.met) && score !== undefined && score >= props.policy.minStrength);
        }} />
    </div>
  );
}
