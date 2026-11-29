/**
 * Purpose: The icon input of the menu entry dialog.
 * Responsibilities: Edit the icon string, preview it live, and say why a fallback is shown.
 * Public APIs: IconField
 * Dependencies: react, @diademwom/react-icon-resolver
 * Notes: The preview resolves in the browser with the shared configuration. Icons from other sites are
 *        grabbed by the server when the entry is saved, so their preview appears after saving.
 */
import type { JSX } from "react";
import { Icon, useIconExplanation } from "@diademwom/react-icon-resolver";

const REASONS: Record<string, string> = {
  unrecognized: "That isn't a known icon format.",
  "provider-disabled": "That kind of icon is turned off here.",
  "unknown-icon": "No icon with that name.",
  unsafe: "That value isn't allowed.",
  "too-long": "That's too long.",
  "missing-context": "This icon needs the item's address.",
  "license-required": "That style needs a Font Awesome Pro licence.",
};

export function IconField(props: { readonly value: string; readonly url: string; readonly onChange: (value: string) => void }): JSX.Element {
  const trimmed = props.value.trim();
  const context = props.url.trim() === "" ? {} : { url: props.url.trim() };
  const explanation = useIconExplanation(trimmed === "" ? "" : trimmed, context);
  return (
    <>
      <label htmlFor="entry-icon">Icon</label>
      <div className="icon-field">
        <span className="icon-preview" aria-hidden="true">{trimmed === "" ? null : <Icon value={trimmed} context={context} size={28} tint={/^(mdi|si)-/.test(trimmed)} />}</span>
        <input id="entry-icon" type="text" maxLength={255} placeholder="e.g. mdi-notebook, hl-jellyfin, si-grafana, fa-house, favicon, 🚀"
          value={props.value} onChange={(event) => { props.onChange(event.target.value); }} />
      </div>
      {trimmed !== "" && explanation.usedFallback
        ? <p className="muted">Showing a placeholder: {REASONS[explanation.reason ?? ""] ?? explanation.message ?? "the icon can't be shown."}</p>
        : <p className="muted">Prefixes: <code>mdi-</code> Material Design, <code>si-</code> Simple Icons, <code>hl-</code> dashboard-icons, <code>sh-</code> selfh.st, <code>fa-</code> Font Awesome; or <code>favicon</code>, <code>generative</code>, an emoji. Leave empty for the first letter.</p>}
    </>
  );
}
