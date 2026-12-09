/**
 * Purpose: The dashboard layout for signed-in users and guests alike.
 * Responsibilities: Sidebar, header bar and main area; route between Home/Sign in, Settings, Account and open
 *                   frames (/app/:id); keep open frames mounted until closed; follow the live menu. Holds the
 *                   sidebar's pinned state (remembered) and, on phones, whether the navigation drawer is open.
 *                   Opens widgets' links in the menu app they belong to (frame-links) once the server allows them,
 *                   else in a new tab (widgets/widget-links).
 * Public APIs: AppShell
 * Dependencies: react, react-router, ../api/http, ../app/*, ../admin/AdminArea, ../widgets/widget-links, ../ui/dialog-host, ./*
 * Notes: Guests get the shell too, with the items allowed for Guest and the sign-in form as Home.
 *        Hovering the sidebar overlays the header and canvas; only pinning moves them. On phone widths the
 *        sidebar is a drawer opened from the header and closed by navigating, its X, Escape or the backdrop;
 *        focus returns to the header's menu button when it closes from inside.
 *        Settings and Account stay loaded while an app or another page is shown (kept panes, closed with the
 *        header's X), so an open dialog keeps what was typed; they reload their data when shown again.
 *        Hiding entries here is convenience only; the server filters the menu and guards every route. A page a
 *        widget's link opens in a frame travels as navigation state, never in the address bar, so a crafted
 *        Calomir link can't make a framed app load a page of its choosing.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from "react";
import { Navigate, Route, Routes, useLocation, useMatch, useNavigate } from "react-router";
import { AdminArea, adminSections } from "../admin/AdminArea.js";
import { signOut as endSession } from "../app/auto-sign-in.js";
import { useTranslation } from "react-i18next";
import { AccountArea } from "../app/AccountArea.js";
import { ConfirmEmailPage, ForgotPasswordPage, LinkAccountConfirmPage, LinkAccountPage, ResetPasswordPage } from "../app/EmailLinkPages.js";
import { LoginForm } from "../app/LoginForm.js";
import { NoticesBanner } from "../app/NoticesBanner.js";
import { PreviewBanner, PreviewContext } from "../app/preview.js";
import type { Me } from "../app/types.js";
import { FrameCanvas } from "./FrameCanvas.js";
import { HeaderBar } from "./HeaderBar.js";
import { HomePage } from "./HomePage.js";
import { Sidebar, type ShellLink } from "./Sidebar.js";
import { RevealContext, useKeptLocation } from "./kept-pane.js";
import { UpdateNotice } from "./UpdateNotice.js";
import { flattenMenu, useLiveData } from "./use-live-data.js";
import { WidgetBoard } from "../widgets/WidgetBoard.js";
import { useOpenFrames } from "./use-open-frames.js";
import { getJson, postJson } from "../api/http.js";
import { openInNewTab, WidgetLinkContext } from "../widgets/widget-links.js";
import { frameItemFor } from "./frame-links.js";
import { DialogHost } from "../ui/dialog-host.js";

const PINNED_KEY = "calomir.navPinned";

function readPinned(): boolean {
  try {
    return window.localStorage.getItem(PINNED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Pages that show guests the sign-in form, where the header's "Sign in" link would be a duplicate. */
function showsSignInForm(path: string, guestHasHome: boolean): boolean {
  return (path === "/" && !guestHasHome) || path === "/signin" || path === "/settings" || path.startsWith("/settings/") || path === "/account" || path.startsWith("/account/");
}

interface AppShellProps {
  readonly me: Me;
  readonly onMeChanged: (me: Me) => void;
  readonly reloadMe: () => void;
}

export function AppShell(props: AppShellProps): JSX.Element {
  const { me } = props;
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const signedIn = me.principal.kind !== "guest";
  // Settings and Account stay loaded while an app or another page is shown (closed with their X).
  const keptSettings = useKeptLocation(location, "/settings", signedIn);
  const keptAccount = useKeptLocation(location, "/account", signedIn);
  const appMatch = useMatch("/app/:id");
  // A preview is a different view: the live stream starts again for it.
  const identity = `${me.principal.kind === "guest" ? "guest" : me.principal.id}${me.preview === null ? "" : `|${me.preview.kind}:${me.preview.id ?? ""}`}`;
  const live = useLiveData(identity, props.reloadMe);
  const menu = live.menu;
  const widgets = live.widgets ?? [];
  // A guest gets a Home page only when an admin allowed Guest at least one widget; otherwise Home is the sign-in form.
  const guestHasHome = me.principal.kind === "guest" && widgets.length > 0;
  const items = useMemo(() => flattenMenu(menu ?? { entries: [] }), [menu]);
  const visibleIds = useMemo(() => new Set(items.map((item) => item.id)), [items]);
  const frames = useOpenFrames(visibleIds, menu !== undefined);
  const openFrame = frames.open;
  const [reloads, setReloads] = useState<Record<string, number>>({});
  /** Pages inside menu apps that widgets' links opened, by item id (kept in memory, never in the address bar). */
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [pinned, setPinned] = useState(readPinned);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerToggle = useRef<HTMLButtonElement>(null);
  const drawerWasOpen = useRef(false);
  // When the drawer closes with focus inside it (its X, Escape), focus returns to the header's menu button.
  useEffect(() => {
    if (drawerOpen) {
      drawerWasOpen.current = true;
      return;
    }
    if (drawerWasOpen.current) {
      drawerWasOpen.current = false;
      const focused = document.activeElement;
      if (focused === null || focused === document.body || focused.closest(".sidebar") !== null) {
        drawerToggle.current?.focus();
      }
    }
  }, [drawerOpen]);
  useEffect(() => {
    try {
      window.localStorage.setItem(PINNED_KEY, pinned ? "1" : "0");
    } catch {
      // Not remembered when storage is unavailable.
    }
  }, [pinned]);
  // Navigating (opening an item, a page) closes the phone drawer.
  useEffect(() => { setDrawerOpen(false); }, [location.pathname]);
  useEffect(() => {
    if (!drawerOpen) {
      return;
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setDrawerOpen(false);
      }
    };
    document.addEventListener("keydown", closeOnEscape);
    return (): void => { document.removeEventListener("keydown", closeOnEscape); };
  }, [drawerOpen]);

  const activeId = appMatch?.params.id;
  const activeItem = items.find((item) => item.id === activeId);
  // A widget's link arrives as navigation state: load that page in the item's frame, then drop the state.
  const frameUrl: unknown = (location.state as { frameUrl?: unknown } | null)?.frameUrl;
  useEffect(() => {
    if (activeItem === undefined || typeof frameUrl !== "string") {
      return;
    }
    setTargets((current) => ({ ...current, [activeItem.id]: frameUrl }));
    setReloads((current) => ({ ...current, [activeItem.id]: (current[activeItem.id] ?? 0) + 1 }));
    void navigate(location.pathname, { replace: true, state: null });
  }, [activeItem, frameUrl, location.pathname, navigate]);
  /** A widget's link: in the menu app it belongs to (if it opens in a frame), after the server allows it; else a new tab. */
  // Apps' up/down badges: checked by the server, asked for every minute while they're shown.
  const [statuses, setStatuses] = useState<Readonly<Record<string, "up" | "down">> | undefined>(undefined);
  useEffect(() => {
    if (!me.menuStatus || menu === undefined) {
      setStatuses(undefined);
      return;
    }
    let stopped = false;
    const load = (): void => {
      getJson<Record<string, "up" | "down">>("/api/menu/status").then((result) => { if (!stopped) { setStatuses(result); } }, () => { /* Keep the last answer. */ });
    };
    load();
    const timer = window.setInterval(load, 60_000);
    return (): void => { stopped = true; window.clearInterval(timer); };
  }, [me.menuStatus, menu]);
  const openWidgetLink = useCallback((widgetId: string, url: string): void => {
    const item = frameItemFor(items, url);
    if (item === undefined) {
      openInNewTab(widgetId, url);
      return;
    }
    // The server checks the link, maps a ping-address link to the app's public address, and names the frame, if any.
    void postJson<{ url: string; itemId: string | null }>(`/api/widgets/${encodeURIComponent(widgetId)}/link`, { url }).then(
      (target) => {
        if (target.itemId === null) {
          window.open(target.url, "_blank", "noopener,noreferrer");
        } else {
          void navigate(`/app/${target.itemId}`, { state: { frameUrl: target.url } });
        }
      },
      () => { /* Refused: the widget may not open it, so nothing opens. */ },
    );
  }, [items, navigate]);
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
    { key: "home", label: t("shell.home"), to: "/", icon: "fa-house" },
    ...(adminSections(me).length > 0 ? [{ key: "settings", label: t("shell.settings"), icon: "fa-gear",
      // Back to where Settings was left (it stays loaded), else its first page.
      to: keptSettings.location === undefined ? "/settings" : `${keptSettings.location.pathname}${keptSettings.location.search}`,
      loaded: keptSettings.location !== undefined }] : []),
  ];
  const activeKey = activeItem !== undefined ? `item:${activeItem.id}` : location.pathname.startsWith("/settings") ? "settings" : location.pathname === "/" ? "home" : "";
  const guest = me.principal.kind === "guest";
  const title = activeItem?.label ?? (activeKey === "settings" ? t("shell.settings")
    : guest && !(guestHasHome && location.pathname === "/") ? t("shell.signIn")
    : location.pathname === "/account" || location.pathname.startsWith("/account/") ? t("shell.account")
    : t("shell.home"));

  const closeActive = useCallback((): void => {
    if (activeItem === undefined) {
      return;
    }
    const next = frames.close(activeItem.id);
    void navigate(next === undefined ? "/" : `/app/${next}`);
  }, [activeItem, frames, navigate]);
  const signOut = useCallback((): void => {
    void endSession().then((leaving) => {
      if (!leaving) {
        void navigate("/");
        props.reloadMe();
      }
    });
  }, [navigate, props]);

  const openFrames = frames.ids.map((id) => items.find((item) => item.id === id)).filter((item) => item !== undefined);
  return (
    <PreviewContext.Provider value={me.preview !== null}>
    <WidgetLinkContext.Provider value={openWidgetLink}>
    <div className={`shell${pinned ? " nav-pinned" : ""}${drawerOpen ? " drawer-open" : ""}`}>
      <Sidebar menu={menu} links={links} activeKey={activeKey} openIds={frames.ids} {...(statuses === undefined ? {} : { statuses })} pinned={pinned} onPinnedChange={setPinned} drawerOpen={drawerOpen}
        onCloseDrawer={() => { setDrawerOpen(false); }} />
      {drawerOpen ? <div className="drawer-backdrop" aria-hidden="true" onClick={() => { setDrawerOpen(false); }} /> : null}
      <div className="shell-main">
        <HeaderBar me={me} title={title} activeItem={activeItem} onClose={closeActive} showSignIn={!showsSignInForm(location.pathname, guestHasHome)}
          drawerOpen={drawerOpen} onToggleDrawer={() => { setDrawerOpen(!drawerOpen); }} drawerToggleRef={drawerToggle}
          onReload={() => { if (activeItem !== undefined) { setReloads({ ...reloads, [activeItem.id]: (reloads[activeItem.id] ?? 0) + 1 }); } }}
          onSignOut={signOut}
          onCloseArea={keptSettings.active || keptAccount.active ? (): void => {
            (keptSettings.active ? keptSettings : keptAccount).close();
            void navigate("/");
          } : undefined} />
        <NoticesBanner notices={me.notices} />
        <PreviewBanner me={me} />
        <UpdateNotice me={me} />
        <main className={`canvas${activeItem === undefined ? "" : " framed"}`}>
          <FrameCanvas frames={openFrames} activeId={activeItem?.id} reloads={reloads} targets={targets} />
          {activeItem === undefined ? (
            <div className="canvas-page" hidden={keptSettings.active || keptAccount.active}>
              <DialogHost>
              <Routes>
                <Route path="/" element={me.principal.kind !== "guest" ? <HomePage me={me} widgets={widgets} />
                  : guestHasHome ? <section className="page home"><WidgetBoard widgets={widgets} emptyHint={false} /></section>
                  : live.widgets === undefined ? null : <LoginForm onSignedIn={props.onMeChanged} />} />
                <Route path="/signin" element={me.principal.kind === "guest" ? <LoginForm onSignedIn={props.onMeChanged} /> : <Navigate to="/" replace />} />
                {/* Signed in, Settings and Account render below as kept panes. */}
                <Route path="/settings/*" element={guest ? <LoginForm onSignedIn={props.onMeChanged} /> : null} />
                <Route path="/account/:tab?" element={guest ? <LoginForm onSignedIn={props.onMeChanged} /> : null} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/reset-password" element={<ResetPasswordPage />} />
                <Route path="/confirm-email" element={<ConfirmEmailPage onConfirmed={props.reloadMe} />} />
                <Route path="/link-account" element={<LinkAccountPage />} />
                <Route path="/link-account/confirm" element={<LinkAccountConfirmPage />} />
                <Route path="/app/:id" element={null} />
                <Route path="*" element={<section className="page"><h1>{t("shell.notFoundTitle")}</h1><p className="muted">{t("shell.notFoundText")}</p></section>} />
              </Routes>
              </DialogHost>
            </div>
          ) : null}
          {keptSettings.location === undefined ? null : (
            <div className="canvas-page kept-pane" hidden={!keptSettings.active || activeItem !== undefined}>
              <RevealContext.Provider value={keptSettings.reveals}>
                <DialogHost><Routes location={keptSettings.location}><Route path="/settings/*" element={<AdminArea me={me} />} /></Routes></DialogHost>
              </RevealContext.Provider>
            </div>
          )}
          {keptAccount.location === undefined ? null : (
            <div className="canvas-page kept-pane" hidden={!keptAccount.active || activeItem !== undefined}>
              <RevealContext.Provider value={keptAccount.reveals}>
                <DialogHost><Routes location={keptAccount.location}><Route path="/account/:tab?" element={<AccountArea me={me} reloadMe={props.reloadMe} />} /></Routes></DialogHost>
              </RevealContext.Provider>
            </div>
          )}
        </main>
      </div>
    </div>
    </WidgetLinkContext.Provider>
    </PreviewContext.Provider>
  );
}
