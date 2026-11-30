/**
 * Purpose: Setup wizard step for the default password policy.
 * Responsibilities: Start from the recommended policy (NIST SP 800-63B-4), explain it, let the admin adjust it
 *                   with the same editor as Settings → System → Sign-in, and put the recommendation back on request.
 * Public APIs: PolicyStep
 * Dependencies: ../ui/PolicyFields, ./setup-api
 * Notes: The policy applies to every local account, the first administrator included. Groups can add
 *        stricter rules later; it can be changed any time under Settings → System → Sign-in.
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { describePolicy, PolicyFields } from "../ui/PolicyFields.js";
import type { PasswordPolicy } from "./setup-api.js";

export function PolicyStep(props: { readonly policy: PasswordPolicy; readonly recommended: PasswordPolicy; readonly onChange: (policy: PasswordPolicy) => void }): JSX.Element {
  const { t } = useTranslation();
  const isRecommended = JSON.stringify(props.policy) === JSON.stringify(props.recommended);
  return (
    <>
      <h2>Password policy</h2>
      <p>This is the default policy for every local account, including the administrator you create next. You can change it later under Settings → System → Sign-in, and give groups stricter policies.</p>
      <details className="info">
        <summary>Why these settings? (NIST SP 800-63B-4)</summary>
        <ul>
          <li><strong>At least 15 characters</strong> when a password is the only factor. Length matters more than anything else. (NIST allows 8 when two-factor sign-in is required.)</li>
          <li><strong>No required character types.</strong> Rules like "one digit and one symbol" make passwords harder to remember without making them much harder to guess, so NIST says not to require them.</li>
          <li><strong>Common and easily guessed passwords are refused</strong>: a "Fair" strength rating rejects dictionary words, well-known passwords and patterns, and the username can't be part of the password.</li>
          <li><strong>Long passwords and passphrases are welcome</strong> (up to 1024 characters), and passwords never expire.</li>
        </ul>
      </details>
      <PolicyFields idPrefix="setup-policy" policy={props.policy} onChange={props.onChange} />
      <div className="row">
        <span className="muted">{describePolicy(props.policy, t)}{isRecommended ? " This is the recommended policy." : ""}</span>
        {isRecommended ? null : <button type="button" className="secondary" onClick={() => { props.onChange(props.recommended); }}>Use the recommended policy</button>}
      </div>
    </>
  );
}
