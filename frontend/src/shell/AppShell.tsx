/**
 * Purpose: The dashboard layout for signed-in users and guests alike.
 * Responsibilities: Sidebar, header bar and main area; route between Home/Sign in, Settings, Security and
 *                   open frames (/app/:id); keep open frames mounted until closed; follow the live menu.
 * Public APIs: AppShell
 * Dependencies: react, react-router, ../api/http, ../app/*, ../admin/AdminArea, ./*
 * Notes: Guests get the shell too, with the items allowed for Guest and the sign-in form as Home.
 *        Hiding entries here is convenience only; the server filters the menu and guards every route.
 */
import { useCallback, useEffect, useMemo, useState, type JSX } from "react";
import { Route, Routes, useLocation, useMatch, useNavigate } from "react-router";
import { AdminArea, adminSections } from "../admin/AdminArea.js";
import { postJson } from "../api/http.js";
import { ChangePasswordCard } from "../app/ChangePasswordCard.js";
import { LoginForm } from "../app/LoginForm.js";
import { MfaPage } from "../app/MfaPage.js";
import { NoticesBanner } from "../app/NoticesBanner.js";
import type { Me } from "../app/types.js";
import { FrameCanvas } from "./FrameCanvas.js";
import { HeaderBar } from "./HeaderBar.js";
import { HomePage } from "./HomePage.js";
import { Sidebar, type ShellLink } from "./Sidebar.js";
import { flattenMenu, useLiveMenu } from "./use-live-menu.js";
import { useOpenFrames } from "./use-open-frames.js";

/** Pages that show guests the sign-in form, where the header's "Sign in" link would be a duplicate. */
function showsSignInForm(path: string): boolean {
  return path === "/" || path === "/settings" || path.startsWith("/settings/") || path === "/account/security";
}

interface AppShellProps {
  readonly me: Me;
  readonly onMeChanged: (me: Me) => void;
  readonly reloadMe: () => void;
}

export function AppShell(props: AppShellProps): JSX.Element {
  const { me } = props;
  const navigate = useNavigate();
  const location = useLocation();
  const appMatch = useMatch("/app/:id");
  const identity = me.principal.kind === "guest" ? "guest" : me.principal.id;
  const menu = useLiveMenu(identity, props.reloadMe);
  const items = useMemo(() => flattenMenu(menu ?? { entries: [] }), [menu]);
  const visibleIds = useMemo(() => new Set(items.map((item) => item.id)), [items]);
  const frames = useOpenFrames(visibleIds, menu !== undefined);
  const openFrame = frames.open;
  const [reloads, setReloads] = useState<Record<string, number>>({});

  const activeId = appMatch?.params.id;
  const activeItem = items.find((item) => item.id === activeId);
  useEffect(() => {
    if (activeId === undefined || menu === undefined) {
      return;
    }
    if (activeItem === undefined) {
      void navigate("/", { replace: true });
    } else {
      openFrame(activeItem.id);
    }
  }, [activeId, activeItem, menu, openFrame, navigate]);

  const links: ShellLink[] = [
    { key: "home", label: "Home", to: "/", icon: "fa-house" },
    ...(adminSections(me).length > 0 ? [{ key: "settings", label: "Settings", to: "/settings", icon: "fa-gear" }] : []),
  ];
  const activeKey = activeItem !== undefined ? `item:${activeItem.id}` : location.pathname.startsWith("/settings") ? "settings" : location.pathname === "/" ? "home" : "";
  const title = activeItem?.label ?? (activeKey === "settings" ? "Settings" : location.pathname === "/account/security" ? "Security" : me.principal.kind === "guest" ? "Sign in" : "Home");

  const closeActive = useCallback((): void => {
    if (activeItem === undefined) {
      return;
    }
    const next = frames.close(activeItem.id);
    void navigate(next === undefined ? "/" : `/app/${next}`);
  }, [activeItem, frames, navigate]);
  const signOut = useCallback((): void => {
    void postJson("/api/auth/logout", {}).finally(() => {
      void navigate("/");
      props.reloadMe();
    });
  }, [navigate, props]);

  const openFrames = frames.ids.map((id) => items.find((item) => item.id === id)).filter((item) => item !== undefined);
  return (
    <div className="shell">
      <Sidebar menu={menu} links={links} activeKey={activeKey} openIds={frames.ids} />
      <div className="shell-main">
        <HeaderBar me={me} title={title} activeItem={activeItem} onClose={closeActive} showSignIn={!showsSignInForm(location.pathname)}
          onReload={() => { if (activeItem !== undefined) { setReloads({ ...reloads, [activeItem.id]: (reloads[activeItem.id] ?? 0) + 1 }); } }}
          onSignOut={signOut} />
        <NoticesBanner notices={me.notices} />
        <main className={`canvas${activeItem === undefined ? "" : " framed"}`}>
          <FrameCanvas frames={openFrames} activeId={activeItem?.id} reloads={reloads} />
          {activeItem === undefined ? (
            <div className="canvas-page">
              <Routes>
                <Route path="/" element={me.principal.kind === "guest" ? <LoginForm onSignedIn={props.onMeChanged} /> : <HomePage me={me} />} />
                <Route path="/settings/:tab?" element={me.principal.kind === "guest" ? <LoginForm onSignedIn={props.onMeChanged} /> : <AdminArea me={me} />} />
                <Route path="/account/security" element={me.principal.kind === "guest" ? <LoginForm onSignedIn={props.onMeChanged} /> : (
                  <>
                    {me.principal.sessionMethod === "oidc" ? null : <section className="page"><ChangePasswordCard userInputs={[me.principal.username, me.principal.displayName]} /></section>}
                    <MfaPage />
                  </>
                )} />
                <Route path="/app/:id" element={null} />
                <Route path="*" element={<section className="page"><h1>Not found</h1><p className="muted">There's nothing at this address.</p></section>} />
              </Routes>
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}
