/**
 * Purpose: Shows the server's notices for the current session (from /api/me).
 * Responsibilities: Warn that single-user auto-login is on (dismissable for this browser tab session), and
 *                   that a recovery session is short-lived.
 * Public APIs: NoticesBanner
 * Dependencies: ./types
 * Notes: To hide the single-user warning for good, set singleUser.acknowledgeRisk in config.json.
 */
import { useState, type JSX } from "react";
import type { Notice } from "./types.js";

const DISMISS_KEY = "calomir.dismissedNotices";

function readDismissed(): readonly string[] {
  try {
    const raw: unknown = JSON.parse(window.sessionStorage.getItem(DISMISS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((value): value is string => typeof value === "string") : [];
  } catch {
    return [];
  }
}

const TEXT: Record<Notice, { readonly text: string; readonly dismissable: boolean }> = {
  singleUserAutoLogin: {
    text: "Single-user mode is on: anyone who can reach this dashboard from an allowed network is signed in as the administrator. Set singleUser.acknowledgeRisk to true in config.json to stop showing this.",
    dismissable: true,
  },
  recoverySession: {
    text: "You're signed in with a recovery link. This is a short session that won't be extended; fix the sign-in settings, then sign out.",
    dismissable: false,
  },
};

export function NoticesBanner(props: { readonly notices: readonly Notice[] }): JSX.Element | null {
  const [dismissed, setDismissed] = useState<readonly string[]>(readDismissed);
  const visible = props.notices.filter((notice) => !dismissed.includes(notice));
  if (visible.length === 0) {
    return null;
  }
  const dismiss = (notice: Notice): void => {
    const next = [...dismissed, notice];
    setDismissed(next);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, JSON.stringify(next));
    } catch {
      // Storage may be unavailable; the banner just comes back on reload.
    }
  };
  return (
    <div className="notices">
      {visible.map((notice) => (
        <div key={notice} className="warning row" role="status">
          <span>{TEXT[notice].text}</span>
          {TEXT[notice].dismissable ? <button type="button" className="secondary" onClick={() => { dismiss(notice); }}>Dismiss</button> : null}
        </div>
      ))}
    </div>
  );
}
