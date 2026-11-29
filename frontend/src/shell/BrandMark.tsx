/**
 * Purpose: The instance's logo and name, shown in the header bar and above the sign-in form.
 * Responsibilities: Use the admin's logo (an icon resolver string) or the built-in Calomir logo in the variant the
 *                   current theme and mode ask for, next to the instance name.
 * Public APIs: BrandMark
 * Dependencies: react, @diademwom/react-icon-resolver, ../app/appearance
 * Notes: Branding is instance-wide; themes only choose which built-in logo variant suits them (brand.logo).
 */
import type { JSX } from "react";
import { Icon } from "@diademwom/react-icon-resolver";
import { logoFor, useAppearance } from "../app/appearance.js";

export function BrandMark(props: { readonly size?: "small" | "large" }): JSX.Element {
  const { view } = useAppearance();
  const pixels = props.size === "large" ? 48 : 28;
  return (
    <span className={`brand${props.size === "large" ? " large" : ""}`}>
      {view.logo === null
        ? <img className="brand-logo" src={logoFor(view, view.effective.theme, view.effective.mode)} width={pixels} height={pixels} alt="" />
        : <span className="brand-logo"><Icon value={view.logo} size={pixels} /></span>}
      <span className="brand-name">{view.instanceName}</span>
    </span>
  );
}
