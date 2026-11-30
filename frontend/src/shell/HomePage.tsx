/**
 * Purpose: The signed-in user's home view.
 * Responsibilities: Greet the user and point at the menu. Widgets arrive here in stage 5.
 * Public APIs: HomePage
 * Dependencies: react, ../app/types
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { Me, WidgetSummary } from "../app/types.js";
import { WidgetBoard } from "../widgets/WidgetBoard.js";

export function HomePage(props: { readonly me: Me; readonly widgets: readonly WidgetSummary[] }): JSX.Element {
  const { t } = useTranslation();
  const name = props.me.principal.kind === "user" ? props.me.principal.displayName : "";
  return (
    <section className="page">
      <h1>{t("home.welcome", { name })}</h1>
      {props.widgets.length === 0 ? <p className="muted">{t("home.hint")}</p> : <WidgetBoard widgets={props.widgets} emptyHint={false} />}
    </section>
  );
}
