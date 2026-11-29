/**
 * Purpose: The small square shown for a menu entry (sidebar and menu editor).
 * Responsibilities: Show the entry's icon through the icon resolver when it has one (its initial when there's
 *                   none or the image can't load),
 *                   in a fixed-size badge so the collapsed sidebar stays usable.
 * Public APIs: EntryGlyph
 * Dependencies: react, @diademwom/react-icon-resolver (resolver provided in main.tsx)
 * Notes: Icons are decorative here: the entry's label is always next to it or in the link's title.
 */
import { useState, type JSX } from "react";
import { Icon } from "@diademwom/react-icon-resolver";

/** Single-colour icon sets: drawn in the text colour so they show in both light and dark themes. */
const MONOCHROME = /^(mdi|si)-/;

interface EntryGlyphProps {
  readonly label: string;
  /** A resolver string such as "mdi-notebook", "hl-plex", "fa-house" or "favicon". */
  readonly icon?: string | null;
  /** The entry's URL, used by "favicon" and "generative". */
  readonly url?: string | null;
}

export function EntryGlyph(props: EntryGlyphProps): JSX.Element {
  const icon = props.icon?.trim() ?? "";
  // A remote icon the server couldn't grab (offline, unknown name) shows the initial instead of a broken image.
  const [failed, setFailed] = useState<string | undefined>(undefined);
  if (icon !== "" && failed !== icon) {
    return (
      <span className="glyph has-icon" aria-hidden="true">
        <Icon value={icon} context={props.url == null ? {} : { url: props.url }} size={18} tint={MONOCHROME.test(icon)} onImageError={() => { setFailed(icon); }} />
      </span>
    );
  }
  return <span className="glyph" aria-hidden="true">{props.label.trim().charAt(0).toUpperCase() || "•"}</span>;
}
