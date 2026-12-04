/**
 * Purpose: The Account screen: the signed-in user's own settings, one tab per section, like Settings.
 * Responsibilities: Profile (details and language), Security (password and two-factor sign-in; for single
 *                   sign-on accounts, a note that the provider manages them instead), Appearance (theme and mode),
 *                   at /account/<section>.
 * Public APIs: AccountArea
 * Dependencies: react, react-i18next, ../ui/TabbedArea, ./ProfilePage, ./ChangePasswordCard, ./MfaPage,
 *               ./AppearancePage, ./types
 * Notes: Everything here acts on the caller's own account only; the server takes identity from the session.
 *        Local-only actions are hidden by the account's source, not by how this session signed in; the server
 *        refuses them for single sign-on accounts either way.
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { TabbedArea, type TabSection } from "../ui/TabbedArea.js";
import { AppearancePage } from "./AppearancePage.js";
import { ChangePasswordCard } from "./ChangePasswordCard.js";
import { MfaPage } from "./MfaPage.js";
import { ProfilePage } from "./ProfilePage.js";
import { AppStatusSetting } from "./AppStatusSetting.js";
import { hasPermission, type Me } from "./types.js";

export function AccountArea(props: { readonly me: Me; readonly reloadMe: () => void }): JSX.Element {
  const { t } = useTranslation();
  const { principal } = props.me;
  if (principal.kind === "guest") {
    return <section className="page" />;
  }
  const sections: TabSection[] = [
    { key: "profile", label: t("account.profile"), render: () => <ProfilePage defaultLanguage={props.me.defaultLanguage} onLanguageChanged={props.reloadMe} /> },
    {
      key: "security",
      label: t("account.security"),
      render: () => (principal.source === "oidc" ? (
        <section className="page">
          <h1>{t("security.managedTitle")}</h1>
          <p>{principal.providers.length === 0 ? t("security.managedByProvider") : t("security.managedBy", { providers: principal.providers.join(", ") })}</p>
        </section>
      ) : (
        <>
          <section className="page"><ChangePasswordCard userInputs={[principal.username, principal.displayName]} /></section>
          <MfaPage />
        </>
      )),
    },
    { key: "appearance", label: t("account.appearance"), render: () => (
      <>
        <AppearancePage />
        {hasPermission(props.me, "menu.status") ? <AppStatusSetting on={props.me.menuStatus} onChanged={props.reloadMe} /> : null}
      </>
    ) },
  ];
  return <TabbedArea sections={sections} basePath="/account" label={t("account.sections")} />;
}
