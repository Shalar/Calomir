/**
 * Purpose: Settings → Appearance: branding, the default theme and mode, and installed themes.
 * Responsibilities: Edit the instance name and logo (an icon string, or the Calomir logo), pick the defaults, list
 *                   installed themes with usage and remove them, and install or replace a theme after the server's
 *                   check (errors explained, a preview in each mode before anything is stored).
 * Public APIs: AppearanceAdminPage
 * Dependencies: react, @diademwom/react-icon-resolver, ../api/http, ./use-resource, ../app/appearance, ./ThemeInstaller
 * Notes: Needs appearance.manage; the server checks every request. Users still choose their own theme.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { Icon } from "@diademwom/react-icon-resolver";
import { deleteJson, getJson, putJson } from "../api/http.js";
import { useAppearance, type ModeChoice, type ThemeSummary } from "../app/appearance.js";
import { ThemeSwatch } from "../app/AppearancePage.js";
import { ThemeInstaller } from "./ThemeInstaller.js";
import { SUPPORTED_LANGUAGES } from "../../../src/i18n/languages.js";
import { useResource } from "./use-resource.js";

interface AppearanceSettings {
  readonly instanceName: string;
  readonly logo: string | null;
  readonly defaultTheme: string;
  readonly defaultMode: ModeChoice;
  readonly defaultLanguage: string;
}

interface InstalledTheme extends ThemeSummary {
  readonly installedAt: string | null;
  readonly installedBy: string | null;
  readonly users: number;
}

/** What removing a theme does to the people using it (they move to the built-in theme). */
function removalEffect(theme: InstalledTheme, isDefault: boolean): string {
  const users = theme.users === 0 ? "" : `${String(theme.users)} user${theme.users === 1 ? "" : "s"}`;
  const who = [users, isDefault ? "the default" : ""].filter((part) => part !== "").join(" and ");
  return who === "" ? "" : `It's used by ${who}; they switch to the built-in Calomir theme.`;
}

export function AppearanceAdminPage(): JSX.Element {
  const { reload: reloadAppearance } = useAppearance();
  const settings = useResource(useCallback(() => getJson<AppearanceSettings>("/api/admin/appearance"), []));
  const themes = useResource(useCallback(() => getJson<InstalledTheme[]>("/api/admin/themes"), []));
  const [draft, setDraft] = useState<AppearanceSettings | undefined>(undefined);
  const [saved, setSaved] = useState(false);
  const [removing, setRemoving] = useState<string | undefined>(undefined);
  useEffect(() => { if (settings.data !== undefined) { setDraft(settings.data); } }, [settings.data]);

  const changed = async (): Promise<void> => {
    await Promise.all([themes.reload(), reloadAppearance()]);
  };
  const save = async (): Promise<void> => {
    if (draft === undefined) {
      return;
    }
    setSaved(false);
    const ok = await settings.act(() => putJson("/api/admin/appearance", { ...draft, logo: draft.logo?.trim() === "" ? null : draft.logo }));
    if (ok) {
      setSaved(true);
      await reloadAppearance();
    }
  };
  const remove = async (name: string): Promise<void> => {
    if (await themes.act(() => deleteJson(`/api/admin/themes/${encodeURIComponent(name)}`))) {
      setRemoving(undefined);
      await reloadAppearance();
    }
  };
  const list = themes.data ?? [];
  const chosenDefault = list.find((theme) => theme.name === draft?.defaultTheme);

  return (
    <section className="page appearance-admin">
      <h1>Appearance</h1>
      {list.map((theme) => <link key={theme.name} rel="stylesheet" href={`/api/themes/${encodeURIComponent(theme.name)}/css`} />)}
      {draft === undefined ? <p aria-busy="true">Loading…</p> : (
        <form className="card" aria-label="Branding and defaults" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <h2>Branding and defaults</h2>
          <p className="muted">The name and logo appear in the header, on the sign-in page and in the browser tab, for everyone. The defaults apply to visitors and to users who haven't chosen their own.</p>
          <label htmlFor="instanceName">Name</label>
          <input id="instanceName" type="text" maxLength={64} value={draft.instanceName} onChange={(event) => { setDraft({ ...draft, instanceName: event.target.value }); }} />
          <label htmlFor="logo">Logo (optional)</label>
          <div className="row">
            <input id="logo" type="text" placeholder="Empty for the Calomir logo, or e.g. hl-homarr, mdi-home, fa-star" value={draft.logo ?? ""} onChange={(event) => { setDraft({ ...draft, logo: event.target.value }); }} />
            <span className="logo-preview" aria-hidden="true">
              {draft.logo === null || draft.logo.trim() === "" ? <img src="/brand/calomir-logo-color.svg" width={28} height={28} alt="" /> : <Icon value={draft.logo.trim()} size={28} />}
            </span>
          </div>
          <p className="muted">Uses the same icon names as the menu (see docs/icons.md). Icons from other sites are fetched once by the server, never by visitors' browsers.</p>
          <label htmlFor="defaultTheme">Default theme</label>
          <select id="defaultTheme" value={draft.defaultTheme} onChange={(event) => { setDraft({ ...draft, defaultTheme: event.target.value }); }}>
            {list.map((theme) => <option key={theme.name} value={theme.name}>{theme.displayName}</option>)}
          </select>
          <label htmlFor="defaultMode">Default mode</label>
          <select id="defaultMode" value={draft.defaultMode} onChange={(event) => { setDraft({ ...draft, defaultMode: event.target.value as ModeChoice }); }}>
            {(["dark", "light"] as const).filter((mode) => chosenDefault === undefined || chosenDefault.modes.length === 0 || chosenDefault.modes.includes(mode))
              .map((mode) => <option key={mode} value={mode}>{mode === "dark" ? "Dark" : "Light"}</option>)}
            <option value="system">Follow the visitor's device</option>
          </select>
          <label htmlFor="defaultLanguage">Default language</label>
          <select id="defaultLanguage" value={draft.defaultLanguage} onChange={(event) => { setDraft({ ...draft, defaultLanguage: event.target.value }); }}>
            {SUPPORTED_LANGUAGES.map((language) => <option key={language.code} value={language.code}>{language.name}</option>)}
          </select>
          <p className="muted">Visitors and users who haven't chosen a language get their device's language when Calomir has it, and this one otherwise.</p>
          <div className="row">
            <button type="submit">Save</button>
            {saved ? <span className="muted" role="status">Saved.</span> : null}
          </div>
          {settings.error === undefined ? null : <p className="error" role="alert">{settings.error}</p>}
        </form>
      )}

      <div className="card">
        <h2>Installed themes</h2>
        <div className="table-wrap">
        <table>
          <thead><tr><th scope="col">Theme</th><th scope="col">Modes</th><th scope="col">Used by</th><th scope="col">Installed</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {list.map((theme) => (
              <tr key={theme.name}>
                <td><span className="theme-cell"><ThemeSwatch theme={theme.name} mode={theme.modes[0] ?? "dark"} /> {theme.displayName} <code>{theme.name}</code></span></td>
                <td>{theme.modes.length === 0 ? "One look" : theme.modes.join(", ")}</td>
                <td>{theme.users === 1 ? "1 user" : `${String(theme.users)} users`}{settings.data?.defaultTheme === theme.name ? <span className="badge">Default</span> : null}</td>
                <td>{theme.builtin ? "Built in" : `${theme.installedAt === null ? "" : new Date(theme.installedAt).toLocaleDateString()}${theme.installedBy === null ? "" : ` by ${theme.installedBy}`}`}</td>
                <td>
                  {theme.builtin ? null : removing === theme.name ? (
                    <span className="row">
                      Remove {theme.displayName}? {removalEffect(theme, settings.data?.defaultTheme === theme.name)}
                      <button type="button" className="danger" onClick={() => { void remove(theme.name); }}>Remove</button>
                      <button type="button" className="secondary" onClick={() => { setRemoving(undefined); }}>Cancel</button>
                    </span>
                  ) : <button type="button" className="secondary" onClick={() => { setRemoving(theme.name); }}>Remove…</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        {themes.error === undefined ? null : <p className="error" role="alert">{themes.error}</p>}
      </div>

      <ThemeInstaller installed={list} onInstalled={changed} />
    </section>
  );
}
