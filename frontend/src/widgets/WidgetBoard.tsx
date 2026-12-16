/**
 * Purpose: The widgets on Home, in the order admins arranged them.
 * Responsibilities: Lay out one WidgetFrame per widget the viewer may see, packed so short widgets fill the space under
 *                   their neighbours (styles.css: .widget-board.packed); say so when there are none.
 * Public APIs: WidgetBoard
 * Dependencies: react, react-i18next, ./WidgetFrame, ../app/types
 * Notes: Each widget is isolated in its own sandboxed frame, so one failing widget never breaks the others.
 */
import { useContext, type JSX } from "react";
import { PreviewContext } from "../app/preview.js";
import { useTranslation } from "react-i18next";
import type { WidgetSummary } from "../app/types.js";
import { WidgetFrame } from "./WidgetFrame.js";

export function WidgetBoard(props: { readonly widgets: readonly WidgetSummary[]; readonly emptyHint: boolean }): JSX.Element | null {
  const { t } = useTranslation();
  const previewing = useContext(PreviewContext);
  if (props.widgets.length === 0) {
    return props.emptyHint ? <p className="muted">{t("widgets.none")}</p> : null;
  }
  return (
    <div className={`widget-board${previewing ? "" : " packed"}`} aria-label={t("widgets.board")}>
      {/* Keyed by place too: a widget that moves gets a new frame rather than its frame being moved, which would reload
          it, and a frame that loads twice is stopped (WidgetFrame). */}
      {props.widgets.map((widget, index) => (previewing
        // A preview never runs widgets or calls their services: it only shows which widgets appear.
        ? <div key={widget.id} className="card widget-placeholder" aria-label={widget.title}><strong>{widget.title}</strong><p className="muted">{t("preview.widgetPlaceholder")}</p></div>
        : <WidgetFrame key={`${widget.id}@${String(index)}`} widget={widget} />))}
    </div>
  );
}
