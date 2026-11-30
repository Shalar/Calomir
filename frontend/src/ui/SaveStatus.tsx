/**
 * Purpose: The "Saved." note next to a page form's Save button.
 * Responsibilities: Announce a successful save politely; render nothing otherwise.
 * Public APIs: SaveStatus
 * Dependencies: react, react-i18next
 * Notes: The form clears it on its next edit, so it never describes changes that aren't saved yet.
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";

export function SaveStatus(props: { readonly shown: boolean }): JSX.Element | null {
  const { t } = useTranslation();
  return props.shown ? <span className="muted save-status" role="status">{t("common.saved")}</span> : null;
}
