/**
 * Purpose: Shared editor and summary for a password policy.
 * Responsibilities: Number fields for minimum length and how many uppercase letters, lowercase letters,
 *                   digits and symbols a password needs; a minimum strength; the "no username" and "require
 *                   two-factor sign-in" switches; and a one-line summary.
 * Public APIs: PolicyFields, describePolicy, STRENGTH_NAMES
 * Dependencies: react, ../app/types
 * Notes: Used for the default policy (Settings → Identity) and group policies (Settings → Groups).
 *        Inputs sit at the bottom of equal-height cells, so they line up even when a label wraps.
 */
import type { JSX } from "react";
import type { PasswordPolicy } from "../app/types.js";

type CountField = "minUppercase" | "minLowercase" | "minDigits" | "minSymbols";

const COUNTS: readonly { readonly field: CountField; readonly label: string }[] = [
  { field: "minUppercase", label: "Uppercase letters (at least)" },
  { field: "minLowercase", label: "Lowercase letters (at least)" },
  { field: "minDigits", label: "Digits (at least)" },
  { field: "minSymbols", label: "Symbols (at least)" },
];

/** Names for strength scores, matching the server's checker. */
export const STRENGTH_NAMES = ["No requirement", "Weak", "Fair", "Strong", "Very strong"] as const;

export function PolicyFields(props: { readonly idPrefix: string; readonly policy: PasswordPolicy; readonly onChange: (policy: PasswordPolicy) => void }): JSX.Element {
  const { policy, onChange, idPrefix } = props;
  const number = (value: string, min: number, max: number): number => Math.min(max, Math.max(min, Number.isNaN(Number(value)) ? min : Math.round(Number(value))));
  return (
    <div className="policy-fields">
      <div className="policy-grid">
        <div>
          <label htmlFor={`${idPrefix}-min-length`}>Minimum length</label>
          <input id={`${idPrefix}-min-length`} type="number" min={8} max={128} value={policy.minLength}
            onChange={(event) => { onChange({ ...policy, minLength: number(event.target.value, 8, 128) }); }} />
        </div>
        {COUNTS.map((entry) => (
          <div key={entry.field}>
            <label htmlFor={`${idPrefix}-${entry.field}`}>{entry.label}</label>
            <input id={`${idPrefix}-${entry.field}`} type="number" min={0} max={32} value={policy[entry.field]}
              onChange={(event) => { onChange({ ...policy, [entry.field]: number(event.target.value, 0, 32) }); }} />
          </div>
        ))}
        <div>
          <label htmlFor={`${idPrefix}-min-strength`}>Minimum strength</label>
          <select id={`${idPrefix}-min-strength`} value={policy.minStrength} onChange={(event) => { onChange({ ...policy, minStrength: Number(event.target.value) }); }}>
            {STRENGTH_NAMES.map((name, score) => <option key={name} value={score}>{name}</option>)}
          </select>
        </div>
      </div>
      <p className="muted">Strength estimates how hard a password is to guess: common passwords, words, names, keyboard patterns and the person's own details all count against it.</p>
      <label className="inline">
        <input type="checkbox" checked={policy.disallowUsername} onChange={(event) => { onChange({ ...policy, disallowUsername: event.target.checked }); }} />
        Must not contain the username
      </label>
      <label className="inline">
        <input type="checkbox" checked={policy.requireMfa} onChange={(event) => { onChange({ ...policy, requireMfa: event.target.checked }); }} />
        Require two-factor sign-in (authenticator app)
      </label>
    </div>
  );
}

/** "At least 12 characters, 1 digit and 2 symbols; not the username." */
export function describePolicy(policy: PasswordPolicy): string {
  const parts = [`at least ${String(policy.minLength)} characters`];
  const count = (n: number, one: string, many: string): void => {
    if (n > 0) {
      parts.push(`${String(n)} ${n === 1 ? one : many}`);
    }
  };
  count(policy.minUppercase, "uppercase letter", "uppercase letters");
  count(policy.minLowercase, "lowercase letter", "lowercase letters");
  count(policy.minDigits, "digit", "digits");
  count(policy.minSymbols, "symbol", "symbols");
  const last = parts.pop() ?? "";
  const list = parts.length === 0 ? last : `${parts.join(", ")} and ${last}`;
  const extras = [
    ...(policy.minStrength > 0 ? [`rated ${(STRENGTH_NAMES[policy.minStrength] ?? "").toLowerCase()} or better`] : []),
    ...(policy.disallowUsername ? ["must not contain the username"] : []),
    ...(policy.requireMfa ? ["two-factor sign-in required"] : []),
  ];
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}${extras.length === 0 ? "" : `; ${extras.join("; ")}`}.`;
}
