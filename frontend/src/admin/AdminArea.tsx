/**
 * Purpose: The Settings area: one page with a tab per admin section the user may open.
 * Responsibilities: List sections by permission, show the tab strip, and render the chosen section.
 * Public APIs: AdminArea, adminSections, AdminSection
 * Dependencies: react, react-router, ../app/types, the admin pages
 * Notes: Tabs only reflect what the server allows; every admin route checks its permission itself.
 *        Only people with at least one of these permissions get Settings; About is in the account menu.
 */
import type { JSX } from "react";
import { Link, Navigate, useParams } from "react-router";
import { hasPermission, type Me } from "../app/types.js";
import { AuditPage } from "./AuditPage.js";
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
  { key: "audit", label: "Audit log", permission: "audit.read", render: () => <AuditPage /> },
];

export function adminSections(me: Me): AdminSection[] {
  if (me.principal.kind === "guest") {
    return [];
  }
  return SECTIONS.filter((section) => hasPermission(me, section.permission));
}

export function AdminArea(props: { readonly me: Me }): JSX.Element {
  const { tab } = useParams();
  const sections = adminSections(props.me);
  const current = sections.find((section) => section.key === tab);
  const first = sections[0];
  if (current === undefined) {
    return first === undefined
      ? <section className="page"><p>You don't have access to any settings.</p></section>
      : <Navigate to={`/settings/${first.key}`} replace />;
  }
  return (
    <div className="admin-area">
      <nav className="tabs" aria-label="Settings sections">
        {sections.map((section) => (
          <Link key={section.key} to={`/settings/${section.key}`} className={`tab${section.key === current.key ? " active" : ""}`}
            aria-current={section.key === current.key ? "page" : undefined}>{section.label}</Link>
        ))}
      </nav>
      {current.render(props.me)}
    </div>
  );
}
