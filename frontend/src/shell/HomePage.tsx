/**
 * Purpose: The signed-in user's home view.
 * Responsibilities: Greet the user and point at the menu. Widgets arrive here in stage 5.
 * Public APIs: HomePage
 * Dependencies: react, ../app/types
 */
import type { JSX } from "react";
import type { Me } from "../app/types.js";

export function HomePage(props: { readonly me: Me }): JSX.Element {
  const name = props.me.principal.kind === "user" ? props.me.principal.displayName : "";
  return (
    <section className="page">
      <h1>Welcome, {name}</h1>
      <p className="muted">Open an app from the menu on the left. Apps you open stay open until you close them.</p>
    </section>
  );
}
