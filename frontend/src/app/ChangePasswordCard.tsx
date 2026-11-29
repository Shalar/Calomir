/**
 * Purpose: Lets a signed-in local user change their own password.
 * Responsibilities: Show the rules that apply to them (default policy plus their groups' stricter ones) as a
 *                   live checklist,
 *                   collect the current and new password, and report the server's verdict.
 * Public APIs: ChangePasswordCard
 * Dependencies: react, ../api/http, ./types, ../ui/PasswordInput, ../ui/PolicyFields, ../ui/PasswordRequirements,
 *               ../ui/StrengthMeter
 * Notes: The server checks the current password and the policy; on success it signs out the user's
 *        other sessions. Accounts from an identity provider change their password there instead.
 */
import { useEffect, useState, type JSX } from "react";
import { errorText, getJson, postJson } from "../api/http.js";
import { PasswordInput } from "../ui/PasswordInput.js";
import { describePolicy } from "../ui/PolicyFields.js";
import { PasswordRequirements } from "../ui/PasswordRequirements.js";
import { StrengthMeter } from "../ui/StrengthMeter.js";
import type { EffectivePasswordPolicy } from "./types.js";

interface Props {
  /** Called after a successful change. */
  readonly onChanged?: () => void;
  /** The user's username, then other details (display name); used for the username rule and the strength meter. */
  readonly userInputs?: readonly string[];
}

export function ChangePasswordCard(props: Props): JSX.Element {
  const [policy, setPolicy] = useState<EffectivePasswordPolicy | undefined>(undefined);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [result, setResult] = useState<{ readonly ok: boolean; readonly text: string } | undefined>(undefined);

  useEffect(() => {
    getJson<EffectivePasswordPolicy>("/api/me/password-policy").then(setPolicy, () => { setPolicy(undefined); });
  }, []);

  const mismatch = confirm !== "" && confirm !== next;
  return (
    <form className="card wide" aria-label="Change password" onSubmit={(event) => {
      event.preventDefault();
      setResult(undefined);
      postJson("/api/me/password", { currentPassword: current, newPassword: next }).then(() => {
        setCurrent(""); setNext(""); setConfirm("");
        setResult({ ok: true, text: "Password changed. Your other sessions were signed out." });
        props.onChanged?.();
      }, (caught: unknown) => { setResult({ ok: false, text: errorText(caught) }); });
    }}>
      <h2>Password</h2>
      {policy === undefined ? null : (
        <p className="muted">
          {describePolicy(policy.policy)}
          {policy.fromGroups.length === 0 ? "" : ` Stricter rules come from: ${policy.fromGroups.join(", ")}.`}
        </p>
      )}
      <label htmlFor="current-password">Current password</label>
      <PasswordInput id="current-password" autoComplete="current-password" value={current} onChange={setCurrent} />
      <label htmlFor="new-password">New password</label>
      <PasswordInput id="new-password" autoComplete="new-password" value={next} onChange={setNext} />
      {policy === undefined
        ? <StrengthMeter password={next} userInputs={props.userInputs ?? []} />
        : <PasswordRequirements policy={policy.policy} password={next} username={props.userInputs?.[0] ?? ""} userInputs={props.userInputs?.slice(1) ?? []} />}
      <label htmlFor="confirm-password">Confirm new password</label>
      <PasswordInput id="confirm-password" autoComplete="new-password" value={confirm} onChange={setConfirm} />
      {mismatch ? <p className="error">The new passwords don't match.</p> : null}
      {result === undefined ? null : <p className={result.ok ? "muted" : "error"} role={result.ok ? "status" : "alert"}>{result.text}</p>}
      <button type="submit" disabled={current === "" || next === "" || next !== confirm}>Change password</button>
    </form>
  );
}
