/**
 * Purpose: The countable password rules (length, character classes, username), shared by server and browser.
 * Responsibilities: For a policy and a candidate password, list each rule that applies with whether it's met,
 *                   a short requirement for checklists, and the message to show when it isn't.
 * Public APIs: checkPasswordRules, PasswordRuleCheck, PasswordRules, MAX_PASSWORD_LENGTH
 * Dependencies: none (no Node or DOM APIs, so the frontend imports this file too)
 * Notes: The strength rule lives in ./password-strength (large word lists, loaded on demand in the browser).
 *        PasswordPolicyService.check uses this, so the live checklist and the server always agree.
 */

export const MAX_PASSWORD_LENGTH = 256;

export interface PasswordRules {
  readonly minLength: number;
  readonly minUppercase: number;
  readonly minLowercase: number;
  readonly minDigits: number;
  readonly minSymbols: number;
  readonly disallowUsername: boolean;
}

export interface PasswordRuleCheck {
  readonly id: "length" | "maxLength" | "uppercase" | "lowercase" | "digits" | "symbols" | "username";
  /** The requirement, e.g. "At least 2 digits". */
  readonly requirement: string;
  readonly met: boolean;
  /** What to tell the user when it isn't met, e.g. "Include at least 2 digits." */
  readonly issue: string;
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

function count(password: string, pattern: RegExp): number {
  return Array.from(password.matchAll(pattern)).length;
}

/** Every rule that applies to this policy, in a stable order. Max length appears only when exceeded. */
export function checkPasswordRules(rules: PasswordRules, password: string, username: string): PasswordRuleCheck[] {
  const length = Array.from(new Intl.Segmenter().segment(password)).length;
  const checks: PasswordRuleCheck[] = [
    { id: "length", requirement: `At least ${String(rules.minLength)} characters`, met: length >= rules.minLength, issue: `Use at least ${String(rules.minLength)} characters.` },
  ];
  if (length > MAX_PASSWORD_LENGTH) {
    checks.push({ id: "maxLength", requirement: `At most ${String(MAX_PASSWORD_LENGTH)} characters`, met: false, issue: `Use at most ${String(MAX_PASSWORD_LENGTH)} characters.` });
  }
  const classes: readonly { id: PasswordRuleCheck["id"]; min: number; pattern: RegExp; one: string; many: string; note: string }[] = [
    { id: "uppercase", min: rules.minUppercase, pattern: /\p{Lu}/gu, one: "uppercase letter", many: "uppercase letters", note: "" },
    { id: "lowercase", min: rules.minLowercase, pattern: /\p{Ll}/gu, one: "lowercase letter", many: "lowercase letters", note: "" },
    { id: "digits", min: rules.minDigits, pattern: /\p{Nd}/gu, one: "digit", many: "digits", note: "" },
    { id: "symbols", min: rules.minSymbols, pattern: /[^\p{L}\p{Nd}]/gu, one: "symbol", many: "symbols", note: " (anything that isn't a letter or digit, spaces included)" },
  ];
  for (const entry of classes) {
    if (entry.min > 0) {
      const amount = plural(entry.min, entry.one, entry.many);
      checks.push({ id: entry.id, requirement: `At least ${amount}${entry.note}`, met: count(password, entry.pattern) >= entry.min, issue: `Include at least ${amount}${entry.note}.` });
    }
  }
  if (rules.disallowUsername && username.length > 0) {
    checks.push({ id: "username", requirement: "Doesn't contain the username", met: !password.toLowerCase().includes(username.toLowerCase()), issue: "Don't include your username." });
  }
  return checks;
}
