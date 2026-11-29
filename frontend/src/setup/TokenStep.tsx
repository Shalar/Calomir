/**
 * Purpose: Setup screen that asks for the one-time setup token.
 * Responsibilities: Explain where the token is and submit it.
 * Public APIs: TokenStep
 * Dependencies: ../ui/PasswordInput, react
 */
import { useState, type JSX } from "react";
import { PasswordInput } from "../ui/PasswordInput.js";

export function TokenStep(props: { readonly error: string | undefined; readonly onSubmit: (token: string) => void }): JSX.Element {
  const [value, setValue] = useState("");
  return (
    <main className="center">
      <form className="card" onSubmit={(event) => { event.preventDefault(); props.onSubmit(value.trim()); }}>
        <h1>Set up your dashboard</h1>
        <p className="muted">Enter the setup token printed in the server logs, for example with <code>docker logs &lt;container&gt;</code>.</p>
        <label htmlFor="token">Setup token</label>
        <PasswordInput id="token" value={value} onChange={setValue} />
        {props.error === undefined ? null : <p className="error" role="alert">{props.error}</p>}
        <button type="submit" disabled={value.trim().length === 0}>Continue</button>
      </form>
    </main>
  );
}
