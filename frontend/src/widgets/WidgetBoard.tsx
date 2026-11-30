/**
 * Purpose: The widgets on Home, in the order admins arranged them.
 * Responsibilities: Lay out one WidgetFrame per widget the viewer may see; say so when there are none.
 * Public APIs: WidgetBoard
 * Dependencies: react, react-i18next, ./WidgetFrame, ../app/types
 * Notes: Each widget is isolated in its own sandboxed frame, so one failing widget never breaks the others.
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { WidgetSummary } from "../app/types.js";
import { WidgetFrame } from "./WidgetFrame.js";

export function WidgetBoard(props: { readonly widgets: readonly WidgetSummary[]; readonly emptyHint: boolean }): JSX.Element | null {
  const { t } = useTranslation();
  if (props.widgets.length === 0) {
    return props.emptyHint ? <p className="muted">{t("widgets.none")}</p> : null;
  }
  return (
    <div className="widget-board" aria-label={t("widgets.board")}>
      {props.widgets.map((widget) => <WidgetFrame key={widget.id} widget={widget} />)}
    </div>
  );
}
