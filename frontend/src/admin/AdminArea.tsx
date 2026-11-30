/**
 * Purpose: The Settings area: one page with a tab per admin section the user may open.
 * Responsibilities: List sections by permission, show the tab strip, and render the chosen section.
 * Public APIs: AdminArea, adminSections, AdminSection
 * Dependencies: react, ../ui/TabbedArea, ../app/types, the admin pages
 * Notes: Tabs only reflect what the server allows; every admin route checks its permission itself.
 *        Only people with at least one of these permissions get Settings; About is in the account menu.
 */
import type { JSX } from "react";
import { hasPermission, type Me } from "../app/types.js";
import { TabbedArea } from "../ui/TabbedArea.js";
import { AppearanceAdminPage } from "./AppearanceAdminPage.js";
import { AuditPage } from "./AuditPage.js";
import { SecretsPage } from "./SecretsPage.js";
import { WidgetsAdminPage } from "./widgets/WidgetsAdminPage.js";
import { GroupsPage } from "./groups/GroupsPage.js";
import { MenuEditor } from "./menu/MenuEditor.js";
import { ProvidersPage } from "./ProvidersPage.js";
import { SettingsPage } from "./SettingsPage.js";
import { UsersPage } from "./UsersPage.js";

export interface AdminSection {
  readonly key: string;
  readonly label: string;
  readonly permission: string;
  readonly render: (me: Me) => JSX.Element;
}

const SECTIONS: readonly AdminSection[] = [
  { key: "menu", label: "Menu", permission: "menu.manage", render: () => <MenuEditor /> },
  { key: "users", label: "Users", permission: "users.manage", render: (me) => <UsersPage canResetPasswords={hasPermission(me, "users.manage.passwords")} /> },
  { key: "groups", label: "Groups", permission: "groups.manage", render: (me) => <GroupsPage held={me.permissions} /> },
  { key: "providers", label: "Sign-in providers", permission: "settings.manage", render: () => <ProvidersPage /> },
  { key: "identity", label: "Identity", permission: "settings.manage", render: () => <SettingsPage /> },
  { key: "widgets", label: "Widgets", permission: "widgets.manage", render: () => <WidgetsAdminPage /> },
  { key: "secrets", label: "Secrets", permission: "secrets.manage", render: () => <SecretsPage /> },
  { key: "appearance", label: "Appearance", permission: "appearance.manage", render: () => <AppearanceAdminPage /> },
  { key: "audit", label: "Audit log", permission: "audit.read", render: () => <AuditPage /> },
];

export function adminSections(me: Me): AdminSection[] {
  if (me.principal.kind === "guest") {
    return [];
  }
  return SECTIONS.filter((section) => hasPermission(me, section.permission));
}

export function AdminArea(props: { readonly me: Me }): JSX.Element {
  const sections = adminSections(props.me).map((section) => ({ key: section.key, label: section.label, render: (): JSX.Element => section.render(props.me) }));
  return (
    <TabbedArea sections={sections} basePath="/settings" label="Settings sections"
      empty={<section className="page"><p>You don't have access to any settings.</p></section>} />
  );
}
