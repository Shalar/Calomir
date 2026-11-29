/**
 * Purpose: The frames for open menu items.
 * Responsibilities: Keep one iframe per open item mounted (only the active one visible), reload a frame on
 *                   request, and show a message with a new-tab button instead of a frame when the item's
 *                   site refuses to be framed.
 * Public APIs: FrameCanvas
 * Dependencies: react, ../app/types
 * Notes: The sandbox keeps a framed app from navigating the dashboard itself; scripts, forms, popups and
 *        same-origin storage stay allowed so apps work normally.
 */
import type { JSX } from "react";
import type { MenuItemView } from "../app/types.js";

const SANDBOX = "allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";

interface FrameCanvasProps {
  readonly frames: readonly MenuItemView[];
  readonly activeId: string | undefined;
  /** Bumped per item to force a reload. */
  readonly reloads: Readonly<Record<string, number>>;
}

export function FrameCanvas(props: FrameCanvasProps): JSX.Element {
  return (
    <div className="frames">
      {props.frames.map((item) => {
        const active = item.id === props.activeId;
        if (item.frameStatus === "blocked") {
          return (
            <section key={item.id} className="frame-blocked" hidden={!active} aria-label={`${item.label} can't be shown here`}>
              <h2>{item.label} can't be shown inside the dashboard</h2>
              <p className="muted">Its site doesn't allow being embedded in another page.</p>
              <a className="button" href={item.url} target="_blank" rel="noopener noreferrer">Open {item.label} in a new tab</a>
            </section>
          );
        }
        return (
          <iframe key={`${item.id}:${String(props.reloads[item.id] ?? 0)}`} className="frame" hidden={!active}
            title={item.label} src={item.url} sandbox={SANDBOX} referrerPolicy="no-referrer-when-downgrade" />
        );
      })}
    </div>
  );
}
