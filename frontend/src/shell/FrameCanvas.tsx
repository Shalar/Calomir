/**
 * Purpose: The frames for open menu items.
 * Responsibilities: Keep one iframe per open item mounted (only the active one visible), load a page inside an
 *                   item's app when a widget's link asks for one, reload a frame on request, and show a message with a new-tab button instead of a frame when the item's
 *                   site refuses to be framed.
 * Public APIs: FrameCanvas
 * Dependencies: react, ../app/types
 * Notes: The sandbox keeps a framed app from navigating the dashboard itself; scripts, forms, popups and
 *        same-origin storage stay allowed so apps work normally.
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { MenuItemView } from "../app/types.js";

const SANDBOX = "allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";

interface FrameCanvasProps {
  readonly frames: readonly MenuItemView[];
  readonly activeId: string | undefined;
  /** A page inside an item's app to load instead of its address (a widget's link), by item id. */
  readonly targets: Readonly<Record<string, string>>;
  /** Bumped per item to force a reload. */
  readonly reloads: Readonly<Record<string, number>>;
}

export function FrameCanvas(props: FrameCanvasProps): JSX.Element {
  const { t } = useTranslation();
  return (
    <div className="frames">
      {props.frames.map((item) => {
        const active = item.id === props.activeId;
        if (item.frameStatus === "blocked") {
          return (
            <section key={item.id} className="frame-blocked" hidden={!active} aria-label={t("shell.frameBlockedLabel", { label: item.label })}>
              <h2>{t("shell.frameBlockedTitle", { label: item.label })}</h2>
              <p className="muted">{t("shell.frameBlockedText")}</p>
              <a className="button" href={item.url} target="_blank" rel="noopener noreferrer">{t("shell.frameBlockedOpen", { label: item.label })}</a>
            </section>
          );
        }
        return (
          <iframe key={`${item.id}:${String(props.reloads[item.id] ?? 0)}`} className="frame" hidden={!active}
            title={item.label} src={props.targets[item.id] ?? item.url} sandbox={SANDBOX} referrerPolicy="no-referrer-when-downgrade" />
        );
      })}
    </div>
  );
}
