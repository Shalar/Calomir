/**
 * Purpose: The Settings area: sections (Users & Groups, Menu, Widgets, Appearance, System), each with its pages.
 * Responsibilities: List the pages the user may open (by permission), group them into sections, and render the
 *                   chosen page under two rows of tabs. Older one-level addresses (/settings/users) still work.
 * Public APIs: AdminArea, adminSections, AdminSection
 * Dependencies: react, react-i18next, ../ui/SectionedTabs, ../app/types, the admin pages
 * Notes: Tabs only reflect what the server allows; every admin route checks its permission itself.
 *        Only people with at least one of these permissions get Settings; About is in the account menu.
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { hasPermission, type Me } from "../app/types.js";
import { SectionedTabs } from "../ui/SectionedTabs.js";
import { BrandingPage } from "./BrandingPage.js";
import { AuditPage } from "./AuditPage.js";
import { EmailPage } from "./EmailPage.js";
import { GroupsPage } from "./groups/GroupsPage.js";
import { IconsPage } from "./IconsPage.js";
import { JobsPage } from "./JobsPage.js";
import { MenuEditor } from "./menu/MenuEditor.js";
import { ProvidersPage } from "./ProvidersPage.js";
import { RepositoriesPage } from "./repositories/RepositoriesPage.js";
import { SecretsPage } from "./SecretsPage.js";
import { SignInPage } from "./SignInPage.js";
import { ThemesPage } from "./ThemesPage.js";
import { UpdatesPage } from "./UpdatesPage.js";
import { UsersPage } from "./UsersPage.js";
import { WidgetPackagesPage } from "./widgets/WidgetPackagesPage.js";
import { WidgetsAdminPage } from "./widgets/WidgetsAdminPage.js";

type SectionKey = "people" | "menu" | "widgets" | "appearance" | "system";
type PageKey = "users" | "groups" | "menu" | "widgets" | "packages" | "secrets" | "branding" | "themes" | "icons" | "signIn" | "providers" | "email" | "repositories" | "jobs" | "updates" | "audit";

export interface AdminSection {
  readonly section: SectionKey;
  readonly key: PageKey;
  /** The page's address segment. */
  readonly path: string;
  readonly permission: string;
  readonly render: (me: Me) => JSX.Element;
}

const SECTIONS: readonly { readonly key: SectionKey; readonly icon: string }[] = [
  { key: "people", icon: "fa-users" },
  { key: "menu", icon: "fa-bars" },
  { key: "widgets", icon: "fa-puzzle-piece" },
  { key: "appearance", icon: "fa-palette" },
  { key: "system", icon: "fa-gear" },
];

const PAGES: readonly AdminSection[] = [
  { section: "people", key: "users", path: "users", permission: "users.manage", render: (me) => <UsersPage canResetPasswords={hasPermission(me, "users.manage.passwords")} /> },
  { section: "people", key: "groups", path: "groups", permission: "groups.manage", render: (me) => <GroupsPage held={me.permissions} /> },
  { section: "menu", key: "menu", path: "editor", permission: "menu.manage", render: () => <MenuEditor /> },
  { section: "widgets", key: "widgets", path: "configuration", permission: "widgets.manage", render: (me) => <WidgetsAdminPage canCreateSecrets={hasPermission(me, "secrets.manage")} /> },
  { section: "widgets", key: "packages", path: "installation", permission: "widgets.manage", render: () => <WidgetPackagesPage /> },
  { section: "widgets", key: "secrets", path: "secrets", permission: "secrets.manage", render: () => <SecretsPage /> },
  { section: "appearance", key: "branding", path: "branding", permission: "appearance.manage", render: () => <BrandingPage /> },
  { section: "appearance", key: "themes", path: "themes", permission: "appearance.manage", render: () => <ThemesPage /> },
  { section: "appearance", key: "icons", path: "icons", permission: "icons.manage", render: () => <IconsPage /> },
  { section: "system", key: "signIn", path: "sign-in", permission: "settings.manage", render: () => <SignInPage /> },
  { section: "system", key: "providers", path: "single-sign-on", permission: "settings.manage", render: () => <ProvidersPage /> },
  { section: "system", key: "email", path: "email", permission: "settings.manage", render: () => <EmailPage /> },
  { section: "system", key: "repositories", path: "repositories", permission: "settings.manage", render: () => <RepositoriesPage /> },
  { section: "system", key: "jobs", path: "jobs", permission: "settings.manage", render: () => <JobsPage /> },
  { section: "system", key: "updates", path: "updates", permission: "settings.manage", render: () => <UpdatesPage /> },
  { section: "system", key: "audit", path: "audit-log", permission: "audit.read", render: () => <AuditPage /> },
];

/** Where the one-level addresses of earlier versions moved to. */
const LEGACY: Readonly<Record<string, string>> = {
  users: "people/users", groups: "people/groups", menu: "menu/editor", widgets: "widgets/configuration", secrets: "widgets/secrets",
  appearance: "appearance/branding", identity: "system/sign-in", providers: "system/single-sign-on", audit: "system/audit-log",
};

/** The Settings pages this user may open (empty: no Settings at all). */
export function adminSections(me: Me): AdminSection[] {
  if (me.principal.kind === "guest") {
    return [];
  }
  return PAGES.filter((page) => hasPermission(me, page.permission));
}

export function AdminArea(props: { readonly me: Me }): JSX.Element {
  const { t } = useTranslation();
  const allowed = adminSections(props.me);
  const groups = SECTIONS.map((section) => ({
    key: section.key, icon: section.icon, label: t(`settings.sections.${section.key}`),
    pages: allowed.filter((page) => page.section === section.key)
      .map((page) => ({ key: page.path, label: t(`settings.pages.${page.key}`), render: (): JSX.Element => page.render(props.me) })),
  }));
  return (
    <SectionedTabs groups={groups} basePath="/settings" sectionsLabel={t("settings.sectionsLabel")} pagesLabel={t("settings.pagesLabel")} legacy={LEGACY}
      empty={<section className="page"><p>{t("settings.noAccess")}</p></section>} />
  );
}
