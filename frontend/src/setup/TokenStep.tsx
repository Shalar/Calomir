/**
 * Purpose: Setup screen that asks for the one-time setup token.
 * Responsibilities: Explain where the token is and submit it.
 * Public APIs: TokenStep
 * Dependencies: react
 */
import { useState, type JSX } from "react";

export function TokenStep(props: { readonly error: string | undefined; readonly onSubmit: (token: string) => void }): JSX.Element {
  const [value, setValue] = useState("");
  return (
    <main className="center">
      <form className="card" onSubmit={(event) => { event.preventDefault(); props.onSubmit(value.trim()); }}>
        <h1>Set up your dashboard</h1>
        <p className="muted">Enter the setup token printed in the server logs, for example with <code>docker logs &lt;container&gt;</code>.</p>
        <label htmlFor="token">Setup token</label>
        <input id="token" type="password" autoComplete="off" value={value} onChange={(event) => { setValue(event.target.value); }} />
        {props.error === undefined ? null : <p className="error" role="alert">{props.error}</p>}
        <button type="submit" disabled={value.trim().length === 0}>Continue</button>
      </form>
    </main>
  );
}
