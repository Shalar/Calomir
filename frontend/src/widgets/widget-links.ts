/**
 * Purpose: How a widget's host.openLink is carried out, provided by the shell.
 * Responsibilities: WidgetLinkContext holds the opener; outside the shell (or by default) a link opens in a new tab
 *                   through Calomir's checking route.
 * Public APIs: WidgetLinkContext, WidgetLinkOpener, openInNewTab
 * Dependencies: react
 * Notes: The new tab is opened synchronously from the widget's click, so popup blockers allow it, with no opener and
 *        no referrer; the route itself decides whether to redirect.
 */
import { createContext } from "react";

export type WidgetLinkOpener = (widgetId: string, url: string) => void;

export function openInNewTab(widgetId: string, url: string): void {
  window.open(`/api/widgets/${encodeURIComponent(widgetId)}/open?url=${encodeURIComponent(url)}`, "_blank", "noopener,noreferrer");
}

export const WidgetLinkContext = createContext<WidgetLinkOpener>(openInNewTab);
