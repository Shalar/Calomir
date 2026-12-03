/**
 * Purpose: The instance's logo and name, shown in the header bar and above the sign-in form.
 * Responsibilities: Use the admin's logo (an icon resolver string), else the current theme's own icon for this mode,
 *                   else the built-in Calomir logo in the variant the theme and mode ask for, next to the instance name.
 * Public APIs: BrandMark
 * Dependencies: react, @diademwom/react-icon-resolver, ../app/appearance
 * Notes: Branding is instance-wide and wins; a theme may bring an icon (brand.icon, from its bundle, per mode) and
 *        otherwise chooses which built-in logo variant suits it (brand.logo). A logo or icon that can't load (not
 *        cached, gone) falls back to the next one, never a blank.
 */
import { useState, type JSX } from "react";
import { Icon } from "@diademwom/react-icon-resolver";
import { logoFor, themeIconFor, useAppearance } from "../app/appearance.js";

export function BrandMark(props: { readonly size?: "small" | "large" }): JSX.Element {
  const { view } = useAppearance();
  const pixels = props.size === "large" ? 48 : 28;
  const [failedLogo, setFailedLogo] = useState<string | undefined>(undefined);
  const [failedIcon, setFailedIcon] = useState<string | undefined>(undefined);
  const themeIcon = themeIconFor(view, view.effective.theme, view.effective.mode);
  const builtin = logoFor(view, view.effective.theme, view.effective.mode);
  return (
    <span className={`brand${props.size === "large" ? " large" : ""}`}>
      {view.logo !== null && failedLogo !== view.logo
        ? <span className="brand-logo"><Icon value={view.logo} size={pixels} onImageError={() => { setFailedLogo(view.logo ?? undefined); }} /></span>
        : <img className="brand-logo" src={themeIcon !== null && failedIcon !== themeIcon ? themeIcon : builtin} width={pixels} height={pixels} alt=""
            onError={() => { if (themeIcon !== null) { setFailedIcon(themeIcon); } }} />}
      <span className="brand-name">{view.instanceName}</span>
    </span>
  );
}
