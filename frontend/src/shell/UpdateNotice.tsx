/**
 * Purpose: A short notice for admins when a newer Calomir is available.
 * Responsibilities: For users with settings.manage, ask once per page load whether an update is available on the
 *                   chosen channel; show "Calomir X is available" with a link to Settings → System → Updates, and
 *                   a Dismiss button that hides the notice about that version for this admin (on every device).
 * Public APIs: UpdateNotice
 * Dependencies: react, react-i18next, react-router, ../api/http, ../app/types, ../admin/updates-api
 * Notes: Nothing is shown to anyone else, and nothing is asked of the server without the permission.
 */
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { getJson, postJson } from "../api/http.js";
import type { UpdatesView } from "../admin/updates-api.js";
import { hasPermission, type Me } from "../app/types.js";

export function UpdateNotice(props: { readonly me: Me }): JSX.Element | null {
  const { t } = useTranslation();
  const allowed = hasPermission(props.me, "settings.manage");
  const [updates, setUpdates] = useState<UpdatesView | undefined>(undefined);
  useEffect(() => {
    if (allowed) {
      getJson<UpdatesView>("/api/admin/updates").then(setUpdates, () => { setUpdates(undefined); });
    }
  }, [allowed]);
  const available = updates?.available;
  if (!allowed || updates === undefined || available == null || updates.dismissedVersion === available.version) {
    return null;
  }
  const dismiss = (): void => {
    setUpdates({ ...updates, dismissedVersion: available.version });
    void postJson("/api/admin/updates/dismiss", { version: available.version }).catch(() => undefined);
  };
  return (
    <div className="notices">
      <div className="warning row" role="status">
        <span>{t("notices.updateAvailable", { version: available.version })} <Link to="/settings/system/updates">{t("notices.seeUpdate")}</Link></span>
        <button type="button" className="secondary" onClick={dismiss}>{t("notices.dismiss")}</button>
      </div>
    </div>
  );
}
