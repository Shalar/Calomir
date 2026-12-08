/**
 * Purpose: The dashboard's look in the browser: instance branding, the theme list, and the visitor's theme.
 * Responsibilities: Load /api/appearance, apply the effective theme, mode and cards to <html> (fetching another theme's
 *                   CSS from /api/themes/:name/css when needed), save the user's choice, and pick the logo.
 * Public APIs: AppearanceProvider, useAppearance, applyTheme, applyCards, themeCards, logoFor, themeIconFor, resolvedMode,
 *              AppearanceView, ThemeSummary, ModeChoice, CardChoice, CardGlass, CARD_OPACITY_CHOICES
 * Dependencies: react, ../api/http
 * Notes: The server already rendered the right theme into the page for the first paint; this only follows changes.
 *        Theme CSS is built by the server's theme engine; the browser never sees a theme document.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type JSX, type ReactNode } from "react";
import { getJson, putJson } from "../api/http.js";

export type ModeChoice = "dark" | "light" | "system";
export type LogoVariant = "color" | "light" | "dark";
/** How a theme draws its cards in one mode (src/themes/card-glass.ts). */
export type CardGlass = "solid" | "tinted" | "frosted";
/** A visitor's card choice: the theme's own, or one look for every theme. */
export type CardChoice = "theme" | CardGlass;

/** The glass opacities a visitor can pick, in percent (the server accepts only these). */
export const CARD_OPACITY_CHOICES: readonly number[] = [60, 65, 70, 75, 80, 85, 90, 95, 100];

export interface ThemeSummary {
  readonly name: string;
  readonly displayName: string;
  readonly builtin: boolean;
  readonly modes: readonly string[];
  readonly logos: Readonly<Record<string, LogoVariant>>;
  /** The theme's own icon (an address on this server) per mode, or null where it has none. */
  readonly icons: Readonly<Record<string, string | null>>;
  /** The theme's cards per mode ("default" for one look): solid or glass, and the glass opacity in percent. */
  readonly cards: Readonly<Record<string, { readonly glass: CardGlass; readonly opacity: number }>>;
}

export interface AppearanceView {
  readonly instanceName: string;
  readonly logo: string | null;
  readonly defaultTheme: string;
  readonly defaultMode: ModeChoice;
  readonly themes: readonly ThemeSummary[];
  readonly preference: {
    readonly theme: string | null;
    readonly mode: ModeChoice | null;
    readonly card: CardChoice | null;
    readonly cardOpacity: number | null;
  } | null;
  readonly effective: { readonly theme: string; readonly mode: ModeChoice; readonly card: CardChoice; readonly cardOpacity: number | null };
}

const FALLBACK: AppearanceView = {
  instanceName: "Calomir",
  logo: null,
  defaultTheme: "calomir",
  defaultMode: "dark",
  themes: [],
  preference: null,
  effective: { theme: "calomir", mode: "dark", card: "theme", cardOpacity: null },
};

const LINK_ID = "calomir-theme-link";

/** The theme stylesheet still loading, if any; a newer choice makes an older one's load a no-op. */
let loading: HTMLLinkElement | null = null;

/**
 * Sets data-theme/data-mode, loading the theme's CSS unless the server already inlined it. A theme whose CSS isn't
 * here yet loads beside the current one and takes over once it has arrived, so the page never shows with no theme.
 */
export function applyTheme(theme: string, mode: ModeChoice): void {
  const root = document.documentElement;
  const show = (): void => {
    root.dataset["theme"] = theme;
    root.dataset["mode"] = mode;
  };
  const inlined = document.getElementById("calomir-theme")?.textContent.includes(`[data-theme="${theme}"]`) ?? false;
  const current = document.getElementById(LINK_ID);
  const href = `/api/themes/${encodeURIComponent(theme)}/css`;
  if (inlined || (current instanceof HTMLLinkElement && current.getAttribute("href") === href)) {
    loading?.remove();
    loading = null;
    show();
    return;
  }
  const next = Object.assign(document.createElement("link"), { rel: "stylesheet", href });
  const arrived = (): void => {
    if (loading !== next) {
      return;
    }
    loading = null;
    current?.remove();
    next.id = LINK_ID;
    show();
  };
  // A failed load switches anyway, as before: the theme's names still apply and the page stays usable.
  next.addEventListener("load", arrived);
  next.addEventListener("error", arrived);
  loading?.remove();
  loading = next;
  document.head.appendChild(next);
}

/**
 * Sets data-card and data-card-opacity on <html> (styles.css turns them into the cards' look); the theme's own cards
 * and the theme's own opacity need neither attribute.
 */
export function applyCards(card: CardChoice, opacity: number | null): void {
  const root = document.documentElement;
  if (card === "theme") {
    delete root.dataset["card"];
  } else {
    root.dataset["card"] = card;
  }
  if (opacity === null || !CARD_OPACITY_CHOICES.includes(opacity)) {
    delete root.dataset["cardOpacity"];
  } else {
    root.dataset["cardOpacity"] = String(opacity);
  }
}

/** The theme's cards in a mode: its own entry for the mode, else its single look's, else solid. */
export function themeCards(summary: ThemeSummary | undefined, mode: ModeChoice): { readonly glass: CardGlass; readonly opacity: number } {
  return summary?.cards[resolvedMode(mode)] ?? summary?.cards["default"] ?? { glass: "solid", opacity: 85 };
}

/** The mode actually showing: "system" becomes the device's light or dark. */
export function resolvedMode(mode: ModeChoice): "dark" | "light" {
  if (mode !== "system") {
    return mode;
  }
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** Which built-in logo file suits the theme in this mode. */
export function logoFor(view: AppearanceView, theme: string, mode: ModeChoice): string {
  const summary = view.themes.find((candidate) => candidate.name === theme);
  const variant = summary?.logos[resolvedMode(mode)] ?? summary?.logos["default"] ?? "color";
  return `/brand/calomir-logo-${variant}.svg`;
}

/** The theme's own icon for the header logo in this mode, if it has one. */
export function themeIconFor(view: AppearanceView, theme: string, mode: ModeChoice): string | null {
  const summary = view.themes.find((candidate) => candidate.name === theme);
  const icons = summary?.icons;
  if (icons === undefined) {
    return null;
  }
  const own = icons[resolvedMode(mode)];
  return own !== undefined ? own : icons["default"] ?? null;
}

interface AppearanceContextValue {
  readonly view: AppearanceView;
  /** Whether the device prefers light; changes re-render consumers so "system" logos follow. */
  readonly deviceLight: boolean;
  readonly reload: () => Promise<void>;
  /** Saves the signed-in user's choice (null = instance default) and applies it at once. */
  readonly choose: (theme: string | null, mode: ModeChoice | null) => Promise<void>;
  /** Saves the user's cards (null = the theme's own look, or the theme's own opacity) and applies them at once. */
  readonly chooseCards: (card: CardChoice | null, opacity: number | null) => Promise<void>;
}

const AppearanceContext = createContext<AppearanceContextValue>({
  view: FALLBACK,
  deviceLight: false,
  reload: () => Promise.resolve(),
  choose: () => Promise.resolve(),
  chooseCards: () => Promise.resolve(),
});

export function useAppearance(): AppearanceContextValue {
  return useContext(AppearanceContext);
}

/** Loads appearance for `identity` (reloaded when the visitor signs in or out) and keeps <html> in step. */
export function AppearanceProvider(props: { readonly identity: string; readonly children: ReactNode }): JSX.Element {
  const [view, setView] = useState<AppearanceView>(FALLBACK);
  const reload = useCallback(async (): Promise<void> => {
    try {
      setView(await getJson<AppearanceView>("/api/appearance"));
    } catch {
      // Keep what's showing; the server-rendered theme is still correct.
    }
  }, []);
  useEffect(() => { void reload(); }, [reload, props.identity]);
  useEffect(() => {
    if (view !== FALLBACK) {
      applyTheme(view.effective.theme, view.effective.mode);
      applyCards(view.effective.card, view.effective.cardOpacity);
    }
    document.title = view.instanceName;
  }, [view]);
  // Follow the device when it switches between light and dark (only matters for the logo; CSS follows by itself).
  const [deviceLight, setDeviceLight] = useState(() => window.matchMedia("(prefers-color-scheme: light)").matches);
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: light)");
    const changed = (): void => { setDeviceLight(query.matches); };
    query.addEventListener("change", changed);
    return (): void => { query.removeEventListener("change", changed); };
  }, []);
  const choose = useCallback(async (theme: string | null, mode: ModeChoice | null): Promise<void> => {
    setView(await putJson<AppearanceView>("/api/me/appearance", { theme, mode }));
  }, []);
  const chooseCards = useCallback(async (card: CardChoice | null, opacity: number | null): Promise<void> => {
    setView(await putJson<AppearanceView>("/api/me/appearance", { card, cardOpacity: opacity }));
  }, []);
  const value = useMemo(() => ({ view, reload, choose, chooseCards, deviceLight }), [view, reload, choose, chooseCards, deviceLight]);
  return <AppearanceContext.Provider value={value}>{props.children}</AppearanceContext.Provider>;
}
