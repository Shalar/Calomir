/**
 * Purpose: The signed-in user's home view.
 * Responsibilities: Greet the user (or, while previewing, the previewed person) and show their widgets.
 * Public APIs: HomePage
 * Dependencies: react, ../app/types
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { Me, WidgetSummary } from "../app/types.js";
import { WidgetBoard } from "../widgets/WidgetBoard.js";

export function HomePage(props: { readonly me: Me; readonly widgets: readonly WidgetSummary[] }): JSX.Element {
  const { t } = useTranslation();
  // While previewing, the greeting is the previewed person's (a group's member or a visitor gets the nameless one).
  const preview = props.me.preview;
  const name = preview !== null ? (preview.kind === "user" ? preview.name : "") : props.me.principal.kind === "user" ? props.me.principal.displayName : "";
  return (
    <section className="page home">
      <h1>{name === "" ? t("home.welcomeAnyone") : t("home.welcome", { name })}</h1>
      {props.widgets.length === 0 ? <p className="muted">{t("home.hint")}</p> : <WidgetBoard widgets={props.widgets} emptyHint={false} />}
    </section>
  );
}
