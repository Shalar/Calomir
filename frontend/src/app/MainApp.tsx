/**
 * Purpose: The dashboard shell in normal mode.
 * Responsibilities: Load /api/me, redeem /recover links, show the sign-in page to guests, and for users a top
 *                   bar with navigation (admin links only for the permissions the user has), the notices banner,
 *                   and the current page.
 * Public APIs: MainApp, Me (re-exported)
 * Dependencies: ../api/http, ./router, ./LoginForm, ./RecoverPage, ./NoticesBanner, ./MfaPage, ../admin/*
 * Notes: What a user may do is decided by the server; hiding a link here is convenience, not protection.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { AuditPage } from "../admin/AuditPage.js";
import { GroupsPage } from "../admin/GroupsPage.js";
import { ProvidersPage } from "../admin/ProvidersPage.js";
import { SettingsPage } from "../admin/SettingsPage.js";
import { UsersPage } from "../admin/UsersPage.js";
import { getJson, postJson } from "../api/http.js";
import { LoginForm } from "./LoginForm.js";
import { MfaPage } from "./MfaPage.js";
import { NoticesBanner } from "./NoticesBanner.js";
import { RecoverPage } from "./RecoverPage.js";
import { navigate, usePath } from "./router.js";
import { hasPermission, type Me } from "./types.js";

export type { Me } from "./types.js";

interface NavItem {
  readonly path: string;
  readonly label: string;
  readonly permission: string | undefined;
  readonly render: () => JSX.Element;
}

const PAGES: readonly NavItem[] = [
  { path: "/me/security", label: "Security", permission: undefined, render: () => <MfaPage /> },
  { path: "/admin/users", label: "Users", permission: "users.manage", render: () => <UsersPage /> },
  { path: "/admin/groups", label: "Groups", permission: "groups.manage", render: () => <GroupsPage /> },
  { path: "/admin/providers", label: "Sign-in providers", permission: "settings.manage", render: () => <ProvidersPage /> },
  { path: "/admin/settings", label: "Settings", permission: "settings.manage", render: () => <SettingsPage /> },
  { path: "/admin/audit", label: "Audit log", permission: "audit.read", render: () => <AuditPage /> },
];

export function MainApp(): JSX.Element {
  const [me, setMe] = useState<Me | undefined>(undefined);
  const [recovering, setRecovering] = useState(window.location.pathname === "/recover");
  const path = usePath();

  const load = useCallback(async (): Promise<void> => {
    setMe(await getJson<Me>("/api/me"));
  }, []);

  useEffect(() => {
    if (!recovering) {
      void load();
    }
  }, [load, recovering]);
  const recovered = useCallback((signedIn: Me): void => {
    setMe(signedIn);
    setRecovering(false);
  }, []);

  if (recovering) {
    return <RecoverPage onSignedIn={recovered} />;
  }
  if (me === undefined) {
    return <main className="center" aria-busy="true" />;
  }
  if (me.principal.kind === "guest") {
    return <LoginForm onSignedIn={setMe} />;
  }
  const allowed = PAGES.filter((page) => page.permission === undefined || hasPermission(me, page.permission));
  const current = allowed.find((page) => page.path === path);
  return (
    <>
      <header className="topbar">
        <nav className="row" aria-label="Main">
          <a href="/" className="brand" onClick={(event) => { event.preventDefault(); navigate("/"); }}>Calomir</a>
          {allowed.map((page) => (
            <a key={page.path} href={page.path} aria-current={page.path === path ? "page" : undefined}
              onClick={(event) => { event.preventDefault(); navigate(page.path); }}>{page.label}</a>
          ))}
        </nav>
        <div className="row">
          <span className="muted">{me.principal.displayName}</span>
          <button type="button" className="secondary" onClick={() => { void postJson("/api/auth/logout", {}).then(load); }}>Sign out</button>
        </div>
      </header>
      <NoticesBanner notices={me.notices} />
      <main>{current === undefined ? <section className="page"><p className="muted">Your menu will appear here.</p></section> : current.render()}</main>
    </>
  );
}
