/**
 * Purpose: Setup wizard step for the first administrator's details.
 * Responsibilities: Username, optional display name and email, and a password checked live against the policy
 *                   chosen in the previous step (optional when single-user mode is on in the config file).
 * Public APIs: AdminStep, adminStepReady
 * Dependencies: ../ui/PasswordInput, ../ui/PasswordRequirements, ./wizard-state, ./setup-api
 * Notes: Feedback only: the server checks everything again at Finish. Username sits directly above the password
 *        inside a form, so password managers save the username (not the email) with the password. The email is
 *        checked with the same pattern as the server (src/auth/email-pattern).
 */
import { useState, type JSX } from "react";
import { PasswordInput } from "../ui/PasswordInput.js";
import { PasswordRequirements } from "../ui/PasswordRequirements.js";
import { isEmailAddress } from "../../../src/auth/email-pattern.js";
import type { PasswordPolicy } from "./setup-api.js";
import type { AdminDraft } from "./wizard-state.js";

const USERNAME = /^[\p{L}\p{N}._@-]+$/u;

/** Empty (it's optional) or an address the server will accept. */
export function emailValid(email: string): boolean {
  return email.trim() === "" || isEmailAddress(email);
}

/** Next is allowed once the username is valid, the passwords match, and the password meets the policy. */
export function adminStepReady(admin: AdminDraft, passwordValid: boolean, passwordOptional: boolean): boolean {
  const name = admin.username.trim();
  if (name === "" || !USERNAME.test(name) || !emailValid(admin.email) || admin.password !== admin.confirm) {
    return false;
  }
  return admin.password === "" ? passwordOptional : passwordValid;
}

interface Props {
  readonly admin: AdminDraft;
  readonly policy: PasswordPolicy;
  readonly passwordOptional: boolean;
  readonly onChange: (admin: AdminDraft) => void;
  readonly onPasswordValidity: (valid: boolean) => void;
}

export function AdminStep(props: Props): JSX.Element {
  const { admin, onChange } = props;
  const set = (changes: Partial<AdminDraft>): void => { onChange({ ...admin, ...changes }); };
  const badName = admin.username.trim() !== "" && !USERNAME.test(admin.username.trim());
  const [emailTouched, setEmailTouched] = useState(false);
  const badEmail = !emailValid(admin.email);
  return (
    <form aria-label="First administrator" onSubmit={(event) => { event.preventDefault(); }}>
      <h2>First administrator</h2>
      <p className="muted">This account can manage everything. It's a local account, so it keeps working even if single sign-on is added later and its provider is down.</p>
      <label htmlFor="displayName">Display name (optional)</label>
      <input id="displayName" type="text" autoComplete="name" value={admin.displayName} onChange={(event) => { set({ displayName: event.target.value }); }} />
      <label htmlFor="email">Email (optional)</label>
      <input id="email" type="email" autoComplete="email" aria-invalid={badEmail} value={admin.email} onBlur={() => { setEmailTouched(true); }} onChange={(event) => { set({ email: event.target.value }); }} />
      {badEmail && (emailTouched || admin.password !== "") ? <p className="error">Enter a valid email address, like name@example.com, or leave it empty.</p> : null}
      <label htmlFor="username">Username (what you sign in with)</label>
      <input id="username" name="username" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} value={admin.username} onChange={(event) => { set({ username: event.target.value }); }} />
      {badName ? <p className="error">Use letters, digits and . _ @ - only.</p> : null}
      <label htmlFor="password">Password{props.passwordOptional ? " (optional in single-user mode)" : ""}</label>
      <PasswordInput id="password" autoComplete="new-password" value={admin.password} onChange={(password) => { set({ password }); }} />
      <PasswordRequirements policy={props.policy} password={admin.password} username={admin.username} userInputs={[admin.displayName]} onValidity={props.onPasswordValidity} />
      <label htmlFor="confirm">Confirm password</label>
      <PasswordInput id="confirm" autoComplete="new-password" value={admin.confirm} onChange={(confirm) => { set({ confirm }); }} />
      {admin.confirm !== "" && admin.confirm !== admin.password ? <p className="error">The passwords don't match.</p> : null}
    </form>
  );
}
