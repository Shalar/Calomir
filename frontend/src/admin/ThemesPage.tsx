/**
 * Purpose: Settings → Appearance → Themes: installed themes, and installing new ones.
 * Responsibilities: List installed themes with their modes, users and origin; remove one after a confirmation that
 *                   says who it affects; install or replace a theme (ThemeInstaller); open the theme builder for a new
 *                   theme or a copy of one (?builder=<theme> in the address, so Back works).
 * Public APIs: ThemesPage
 * Dependencies: react, react-i18next, ../api/http, ./use-resource, ../app/appearance, ../app/AppearancePage,
 *               ../ui/ConfirmDialog, ./ThemeInstaller, ./theme-builder/ThemeBuilder,
 *               ./repositories/RepositoryPackages
 * Notes: Needs appearance.manage. People using a removed theme, and the default if it was that theme, move to the
 *        built-in Calomir theme.
 */
import { useCallback, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { deleteJson, getJson } from "../api/http.js";
import { useAppearance, type ThemeSummary } from "../app/appearance.js";
import { ThemeSwatch } from "../app/AppearancePage.js";
import { ConfirmDialog } from "../ui/ConfirmDialog.js";
import { ThemeBuilder } from "./theme-builder/ThemeBuilder.js";
import { ThemeInstaller } from "./ThemeInstaller.js";
import { RepositoryPackages } from "./repositories/RepositoryPackages.js";
import { useResource } from "./use-resource.js";

interface InstalledTheme extends ThemeSummary {
  readonly installedAt: string | null;
  readonly installedBy: string | null;
  readonly users: number;
}

export function ThemesPage(): JSX.Element {
  const { t, i18n } = useTranslation();
  const { reload: reloadAppearance } = useAppearance();
  const themes = useResource(useCallback(() => getJson<InstalledTheme[]>("/api/admin/themes"), []));
  const settings = useResource(useCallback(() => getJson<{ defaultTheme: string }>("/api/admin/appearance"), []));
  const [removing, setRemoving] = useState<InstalledTheme | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [params, setParams] = useSearchParams();
  const building = params.get("builder");
  const list = themes.data ?? [];
  const defaultTheme = settings.data?.defaultTheme;
  const changed = async (): Promise<void> => {
    await Promise.all([themes.reload(), settings.reload(), reloadAppearance()]);
  };
  /** What removing a theme does to the people using it. */
  const effect = (theme: InstalledTheme): string => {
    const isDefault = defaultTheme === theme.name;
    if (theme.users === 0 && !isDefault) {
      return t("settings.themes.removeUnused");
    }
    return isDefault ? t("settings.themes.removeDefault", { count: theme.users }) : t("settings.themes.removeUsed", { count: theme.users });
  };

  if (building !== null) {
    return (
      <ThemeBuilder key={building} from={building} installed={list} onClose={() => { setParams({}); }}
        onInstalled={async () => { await changed(); setParams({}); }} />
    );
  }

  return (
    <section className="page appearance-admin">
      <h1>{t("settings.pages.themes")}</h1>
      {list.map((theme) => <link key={theme.name} rel="stylesheet" href={`/api/themes/${encodeURIComponent(theme.name)}/css`} />)}
      <div className="card">
        <div className="card-header">
          <h2>{t("settings.themes.installed")}</h2>
          <button type="button" onClick={() => { setParams({ builder: "calomir" }); }}>{t("settings.themes.builder.new")}</button>
        </div>
        <div className="table-wrap">
          <table className="stack-on-tablet">
            <thead><tr><th scope="col">{t("settings.themes.theme")}</th><th scope="col">{t("settings.themes.modes")}</th><th scope="col">{t("settings.themes.usedBy")}</th><th scope="col">{t("settings.themes.installedCol")}</th><th scope="col"><span className="sr-only">{t("common.actions")}</span></th></tr></thead>
            <tbody>
              {list.map((theme) => (
                <tr key={theme.name}>
                  <td><span className="theme-cell"><ThemeSwatch theme={theme.name} mode={theme.modes[0] ?? "dark"} /> {theme.displayName} <code>{theme.name}</code></span></td>
                  <td data-label={t("settings.themes.modes")}>{theme.modes.length === 0 ? t("settings.themes.oneLook") : theme.modes.map((mode) => t(`settings.branding.modes.${mode === "light" ? "light" : "dark"}`)).join(", ")}</td>
                  <td data-label={t("settings.themes.usedBy")}>{defaultTheme === theme.name
                    // The default theme is everyone's who hasn't chosen one: say so, not "0 users".
                    ? <>{t("settings.themes.everyoneElse")}{theme.users === 0 ? null : <span className="detail-line muted">{t("settings.themes.alsoChosenBy", { count: theme.users })}</span>}</>
                    : t("settings.themes.users", { count: theme.users })}</td>
                  <td data-label={t("settings.themes.installedCol")}>{theme.builtin ? t("settings.themes.builtIn") : [theme.installedAt === null ? "" : new Date(theme.installedAt).toLocaleDateString(i18n.language), theme.installedBy === null ? "" : t("settings.themes.by", { name: theme.installedBy })].filter((part) => part !== "").join(" ")}</td>
                  <td className="row-actions">
                    <button type="button" className="secondary" aria-label={t("settings.themes.builder.copyTheme", { name: theme.displayName })} onClick={() => { setParams({ builder: theme.name }); }}>{t("settings.themes.builder.copy")}</button>
                    {theme.builtin ? null : <button type="button" className="secondary" aria-label={t("settings.themes.removeTheme", { name: theme.displayName })} onClick={() => { setRemoving(theme); }}>{t("common.remove")}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {themes.error === undefined ? null : <p className="error" role="alert">{themes.error}</p>}
      </div>
      <ThemeInstaller installed={list} onInstalled={changed} />
      <RepositoryPackages kind="themes" onInstalled={changed} />
      {removing === undefined ? null : (
        <ConfirmDialog title={t("settings.themes.removeTitle", { name: removing.displayName })} message={effect(removing)} confirmLabel={t("common.remove")} error={error}
          onCancel={() => { setRemoving(undefined); setError(undefined); }}
          onConfirm={async () => {
            const failed = await themes.attempt(() => deleteJson(`/api/admin/themes/${encodeURIComponent(removing.name)}`));
            setError(failed);
            if (failed === undefined) {
              setRemoving(undefined);
              await changed();
            }
            return failed === undefined;
          }} />
      )}
    </section>
  );
}
