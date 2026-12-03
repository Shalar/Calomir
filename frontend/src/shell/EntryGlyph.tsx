/**
 * Purpose: The small square shown for a menu entry (sidebar and menu editor).
 * Responsibilities: Show the entry's icon through the icon resolver when it has one (its initial when there's
 *                   none or the image can't load), in a fixed-size badge so the collapsed sidebar stays usable.
 *                   An image that fails is retried a few times with backoff (the server may still be grabbing
 *                   a just-saved icon); the initial shows meanwhile, never a blank.
 * Public APIs: EntryGlyph
 * Dependencies: react, @diademwom/react-icon-resolver (resolver provided in main.tsx)
 * Notes: Icons are decorative here: the entry's label is always next to it or in the link's title.
 */
import { useEffect, useState, type JSX } from "react";
import { Icon } from "@diademwom/react-icon-resolver";

/** Single-colour icon sets: drawn in the text colour so they show in both light and dark themes. */
const MONOCHROME = /^(mdi|si)-/;

/** Delays before trying a failed image again; after the last, the initial stays. */
const RETRY_DELAYS_MS = [2000, 6000, 20000];

interface EntryGlyphProps {
  readonly label: string;
  /** A resolver string such as "mdi-notebook", "hl-plex", "fa-house" or "favicon". */
  readonly icon?: string | null;
  /** The entry's URL, used by "favicon" and "generative". */
  readonly url?: string | null;
}

export function EntryGlyph(props: EntryGlyphProps): JSX.Element {
  const icon = props.icon?.trim() ?? "";
  // A remote icon the server couldn't grab (yet) shows the initial instead of a broken image, and is retried.
  const [failure, setFailure] = useState<{ readonly icon: string; readonly attempts: number; readonly waiting: boolean } | undefined>(undefined);
  const attempts = failure?.icon === icon ? failure.attempts : 0;
  const waiting = failure?.icon === icon && failure.waiting;
  useEffect(() => {
    if (!waiting || attempts > RETRY_DELAYS_MS.length) {
      return;
    }
    const timer = setTimeout(() => { setFailure({ icon, attempts, waiting: false }); }, RETRY_DELAYS_MS[attempts - 1]);
    return (): void => { clearTimeout(timer); };
  }, [icon, attempts, waiting]);
  if (icon !== "" && !waiting) {
    return (
      <span className="glyph has-icon" aria-hidden="true">
        <Icon key={attempts} value={icon} context={props.url == null ? {} : { url: props.url }} size={18} tint={MONOCHROME.test(icon)}
          onImageError={() => { setFailure({ icon, attempts: attempts + 1, waiting: true }); }} />
      </span>
    );
  }
  return <span className="glyph" aria-hidden="true">{props.label.trim().charAt(0).toUpperCase() || "•"}</span>;
}
