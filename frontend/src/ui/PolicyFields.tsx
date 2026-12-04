/**
 * Purpose: Shared editor and summary for a password policy.
 * Responsibilities: Number fields for minimum length and how many uppercase letters, lowercase letters,
 *                   digits and symbols a password needs; a minimum strength; the "no username" and "require
 *                   two-factor sign-in" switches; and a one-line summary.
 * Public APIs: PolicyFields, describePolicy
 * Dependencies: react, react-i18next, ../app/types, ./Field
 * Notes: Used for the default policy (Settings → System → Sign-in) and group policies (Settings → Users & Groups → Groups).
 *        Inputs sit at the bottom of equal-height cells, so they line up even when a label wraps.
 */
import type { TFunction } from "i18next";
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { PasswordPolicy } from "../app/types.js";
import { Field } from "./Field.js";

type CountField = "minUppercase" | "minLowercase" | "minDigits" | "minSymbols";

const COUNTS: readonly CountField[] = ["minUppercase", "minLowercase", "minDigits", "minSymbols"];

/** Strength scores a policy can require (0 = no requirement), matching the server's checker. */
const STRENGTH_SCORES = ["0", "1", "2", "3", "4"] as const;

export function PolicyFields(props: { readonly idPrefix: string; readonly policy: PasswordPolicy; readonly onChange: (policy: PasswordPolicy) => void }): JSX.Element {
  const { t } = useTranslation();
  const { policy, onChange, idPrefix } = props;
  const number = (value: string, min: number, max: number): number => Math.min(max, Math.max(min, Number.isNaN(Number(value)) ? min : Math.round(Number(value))));
  return (
    <div className="policy-fields">
      <div className="policy-grid">
        <Field id={`${idPrefix}-min-length`} label={t("password.policy.minLength")}>
          {(control) => <input {...control} type="number" min={8} max={128} value={policy.minLength}
            onChange={(event) => { onChange({ ...policy, minLength: number(event.target.value, 8, 128) }); }} />}
        </Field>
        {COUNTS.map((field) => (
          <Field key={field} id={`${idPrefix}-${field}`} label={t(`password.policy.${field}`)}>
            {(control) => <input {...control} type="number" min={0} max={32} value={policy[field]}
              onChange={(event) => { onChange({ ...policy, [field]: number(event.target.value, 0, 32) }); }} />}
          </Field>
        ))}
        <Field id={`${idPrefix}-min-strength`} label={t("password.policy.minStrength")}>
          {(control) => (
            <select {...control} value={policy.minStrength} onChange={(event) => { onChange({ ...policy, minStrength: Number(event.target.value) }); }}>
              {STRENGTH_SCORES.map((score) => <option key={score} value={score}>{t(`password.policy.strength.${score}`)}</option>)}
            </select>
          )}
        </Field>
      </div>
      <p className="muted">{t("password.policy.strengthHelp")}</p>
      <label className="inline">
        <input type="checkbox" checked={policy.disallowUsername} onChange={(event) => { onChange({ ...policy, disallowUsername: event.target.checked }); }} />
        {t("password.policy.disallowUsername")}
      </label>
      <label className="inline">
        <input type="checkbox" checked={policy.requireMfa} onChange={(event) => { onChange({ ...policy, requireMfa: event.target.checked }); }} />
        {t("password.policy.requireMfa")}
      </label>
    </div>
  );
}

/** "At least 12 characters, 1 digit and 2 symbols; not the username." Pass the caller's `t`. */
export function describePolicy(policy: PasswordPolicy, t: TFunction): string {
  const parts = [t("password.summary.length", { count: policy.minLength })];
  for (const field of COUNTS) {
    if (policy[field] > 0) {
      parts.push(t(`password.summary.${field}`, { count: policy[field] }));
    }
  }
  const last = parts.pop() ?? "";
  const list = parts.length === 0 ? last : t("password.summary.list", { items: parts.join(", "), last });
  const extras = [
    ...(policy.minStrength > 0 ? [t("password.summary.strength", { level: t(`password.strengthNames.${String(policy.minStrength) as "1"}`) })] : []),
    ...(policy.disallowUsername ? [t("password.summary.noUsername")] : []),
    ...(policy.requireMfa ? [t("password.summary.mfa")] : []),
  ];
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}${extras.length === 0 ? "" : `; ${extras.join("; ")}`}.`;
}
