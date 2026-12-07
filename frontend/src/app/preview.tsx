/**
 * Purpose: "See as" in the browser: start and stop previewing someone else's view, and the banner while it's on.
 * Responsibilities: startPreview / stopPreview call /api/preview and reload into the new view (stopping returns to
 *                   the page the preview was started from); PreviewBanner says
 *                   whose view this is, that nothing can be changed, and offers Stop previewing; PreviewContext tells
 *                   widgets to show a placeholder instead of running.
 * Public APIs: PreviewContext, PreviewBanner, startPreview, stopPreview, PreviewTarget
 * Dependencies: react, react-i18next, ../api/http, ./types
 * Notes: The server builds the previewed view and refuses every change while it's on; this only reflects that.
 *        A full reload switches views, so every cached piece (menu, widgets, live stream) starts fresh.
 */
import { createContext, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, errorText, postJson } from "../api/http.js";
import type { Me } from "./types.js";

export type PreviewTarget = { readonly kind: "group" | "user"; readonly id: string } | { readonly kind: "guest" };

/** True while previewing: widgets show a placeholder and make no calls. */
export const PreviewContext = createContext(false);

/** Where the preview was started from, so stopping returns there (a per-tab convenience; Home without it). */
const RETURN_KEY = "calomir.previewReturn";

/** Starts a preview and opens Home in it. Resolves to an error message when the server refuses. */
export async function startPreview(target: PreviewTarget): Promise<string | undefined> {
  try {
    await postJson("/api/preview", target);
  } catch (caught: unknown) {
    return errorText(caught);
  }
  try {
    sessionStorage.setItem(RETURN_KEY, `${window.location.pathname}${window.location.search}`);
  } catch {
    // No storage (a private window, say): stopping stays where it is.
  }
  window.location.assign("/");
  return undefined;
}

/** Stops previewing and goes back to the page the preview was started from (the Users or Groups page). */
export async function stopPreview(): Promise<void> {
  await deleteJson("/api/preview").catch(() => undefined);
  let back: string | null;
  try {
    back = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
  } catch {
    back = null;
  }
  // Only a path on this site.
  if (back !== null && back.startsWith("/") && !back.startsWith("//")) {
    window.location.assign(back);
  } else {
    window.location.reload();
  }
}

export function PreviewBanner(props: { readonly me: Me }): JSX.Element | null {
  const { t } = useTranslation();
  const preview = props.me.preview;
  if (preview === null) {
    return null;
  }
  const who = preview.kind === "guest" ? t("preview.guest") : preview.kind === "group" ? t("preview.group", { name: preview.name }) : t("preview.user", { name: preview.name });
  return (
    <div className="notices">
      <div className="warning row preview-banner" role="status">
        <span><strong>{t("preview.seeing", { who })}</strong> {t("preview.readOnly")}</span>
        <button type="button" onClick={() => { void stopPreview(); }}>{t("preview.stop")}</button>
      </div>
    </div>
  );
}
