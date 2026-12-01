/**
 * Purpose: Holds a signed-in user at one screen until they meet their password policy.
 * Responsibilities: Explain what's needed and why (which groups' policies), offer the password change and/or
 *                   two-factor setup, a way to continue once done, and signing out.
 * Public APIs: RequiredActionsPage
 * Dependencies: react, ../api/http, ./types, ./ChangePasswordCard, ./MfaPage
 * Notes: The server refuses every other request until the actions are done, so this screen only reflects
 *        that. After two-factor setup the user continues by hand, so they can save their recovery codes.
 */
import type { JSX } from "react";
import { signOut } from "./auto-sign-in.js";
import { ChangePasswordCard } from "./ChangePasswordCard.js";
import { MfaPage } from "./MfaPage.js";
import type { Me } from "./types.js";

export function RequiredActionsPage(props: { readonly me: Me; readonly reloadMe: () => void }): JSX.Element {
  const { actions, fromGroups } = props.me.requiredActions;
  const principal = props.me.principal;
  const inputs = principal.kind === "user" ? [principal.username, principal.displayName] : [];
  const why = fromGroups.length === 0 ? "the password policy" : `the password policy of ${fromGroups.join(", ")}`;
  return (
    <main className="required-actions">
      <section className="page">
        <h1>Before you continue</h1>
        {actions.includes("changePassword") ? <p>Your password doesn't meet {why} any more. Choose a new one.</p> : null}
        {actions.includes("setUpMfa") ? <p>{fromGroups.length === 0 ? "Your account requires" : `Your groups (${fromGroups.join(", ")}) require`} two-factor sign-in. Set up an authenticator app.</p> : null}
        <div className="row">
          <button type="button" className="secondary" onClick={() => { void signOut().then((leaving) => { if (!leaving) { props.reloadMe(); } }); }}>Sign out</button>
        </div>
      </section>
      {actions.includes("changePassword") ? <section className="page"><ChangePasswordCard userInputs={inputs} onChanged={props.reloadMe} /></section> : null}
      {actions.includes("setUpMfa") ? (
        <>
          <MfaPage />
          <section className="page">
            <button type="button" onClick={props.reloadMe}>I've set it up: continue</button>
          </section>
        </>
      ) : null}
    </main>
  );
}
