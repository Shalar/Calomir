/**
 * Purpose: The "Install a theme" panel in Settings → Appearance → Themes.
 * Responsibilities: Take a theme file (JSON, or a .zip bundle with a backdrop and icon), or pasted JSON, and a name, have the server check it, show every problem it
 *                   found or a preview in each of its modes, then install it (replacing a theme of the same name).
 * Public APIs: ThemeInstaller
 * Dependencies: react, react-i18next, ../api/http, ../app/appearance, ../ui/Field
 * Notes: The browser only parses the JSON (or base64-encodes the bundle) to send it; the server's theme engine does every check again on install.
 *        Preview CSS comes from the server and is scoped to [data-theme-preview]; it's set as text, never as HTML.
 */
import { useTranslation } from "react-i18next";
import { useState, type JSX } from "react";
import { ApiError, errorText, postJson } from "../api/http.js";
import type { ThemeSummary } from "../app/appearance.js";
import { Field } from "../ui/Field.js";

interface ThemeProblem {
  readonly message: string;
  readonly pointer?: string;
  readonly variant?: string;
}

interface ThemeCheck {
  readonly ok: boolean;
  readonly errors: readonly ThemeProblem[];
  readonly warnings: readonly ThemeProblem[];
  readonly displayName: string;
  readonly modes: readonly string[];
  readonly previewCss: string;
}

const MAX_FILE_BYTES = 200 * 1024;
/** theme-engine's bundle limit. */
const MAX_BUNDLE_BYTES = 6 * 1024 * 1024;

/** A bundle chosen for upload: its file name and its bytes as base64. */
interface Bundle {
  readonly file: string;
  readonly data: string;
}

async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
}
const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** A theme name from a file name or display name: "Harbor Night.theme.json" → "harbor-night". */
function suggestName(text: string): string {
  return text.toLowerCase().replace(/\.theme\.json$|\.json$|\.theme\.zip$|\.zip$/, "").replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
}

function describe(problem: ThemeProblem): string {
  return [problem.pointer, problem.variant === undefined ? undefined : `(${problem.variant})`, problem.message].filter((part) => part !== undefined && part !== "").join(" ");
}

export function ThemeInstaller(props: { readonly installed: readonly ThemeSummary[]; readonly onInstalled: () => Promise<void> }): JSX.Element {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [source, setSource] = useState("");
  const [bundle, setBundle] = useState<Bundle | undefined>(undefined);
  const [check, setCheck] = useState<ThemeCheck | undefined>(undefined);
  const [checkedFor, setCheckedFor] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  const [done, setDone] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const existing = props.installed.find((theme) => theme.name === name);

  const parsed = (): unknown => {
    try {
      return JSON.parse(source) as unknown;
    } catch {
      throw new Error(t("settings.themes.install.notJson"));
    }
  };
  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(undefined);
    setDone(undefined);
    try {
      await work();
    } catch (caught: unknown) {
      setError(caught instanceof Error && !(caught instanceof ApiError) ? caught.message : errorText(caught));
    } finally {
      setBusy(false);
    }
  };
  const runCheck = (): Promise<void> => run(async () => {
    if (bundle !== undefined) {
      const chosen = name !== "" ? name : suggestName(bundle.file) || "theme";
      setName(chosen);
      setCheck(await postJson<ThemeCheck>("/api/admin/themes/bundle/check", { name: chosen, data: bundle.data }));
      setCheckedFor(`${chosen}\n${bundle.file}`);
      return;
    }
    const document = parsed();
    const own = typeof document === "object" && document !== null && "name" in document && typeof document.name === "string" ? suggestName(document.name) : "";
    const chosen = name !== "" ? name : own !== "" ? own : "theme";
    setName(chosen);
    const result = await postJson<ThemeCheck>("/api/admin/themes/check", { name: chosen, document });
    setCheck(result);
    setCheckedFor(`${chosen}\n${source}`);
  });
  const install = (): Promise<void> => run(async () => {
    const result = bundle === undefined
      ? await postJson<ThemeCheck>("/api/admin/themes", { name, document: parsed() })
      : await postJson<ThemeCheck>("/api/admin/themes/bundle", { name, data: bundle.data });
    setDone(t(existing === undefined ? "settings.themes.install.installed" : "settings.themes.install.replaced", { name: result.displayName }));
    setCheck(undefined);
    setSource("");
    setBundle(undefined);
    setName("");
    await props.onInstalled();
  });
  const readFile = (file: File | undefined): void => {
    if (file === undefined) {
      return;
    }
    const zip = /\.zip$/i.test(file.name);
    if (file.size > (zip ? MAX_BUNDLE_BYTES : MAX_FILE_BYTES)) {
      setError(t(zip ? "settings.themes.install.bundleTooBig" : "settings.themes.install.tooBig"));
      return;
    }
    if (zip) {
      void base64Of(file).then((data) => {
        setBundle({ file: file.name, data });
        setSource("");
        setCheck(undefined);
        if (name === "") {
          setName(suggestName(file.name));
        }
      });
      return;
    }
    void file.text().then((text) => {
      setBundle(undefined);
      setSource(text);
      setCheck(undefined);
      if (name === "") {
        setName(suggestName(file.name));
      }
    });
  };
  const current = check !== undefined && checkedFor === `${name}\n${bundle?.file ?? source}`;
  const previewName = checkedFor.split("\n")[0] ?? name;

  return (
    <form className="card" aria-label={t("settings.themes.install.title")} onSubmit={(event) => { event.preventDefault(); void install(); }}>
      <h2>{t("settings.themes.install.title")}</h2>
      <p className="muted">{t("settings.themes.install.intro")}</p>
      <Field id="themeFile" label={t("settings.themes.install.file")}>
        {(control) => <input {...control} type="file" accept=".json,application/json,.zip,application/zip" onChange={(event) => { readFile(event.target.files?.[0]); }} />}
      </Field>
      {bundle === undefined ? (
        <Field id="themeSource" label={t("settings.themes.install.paste")}>
          {(control) => <textarea {...control} className="code" rows={6} spellCheck={false} value={source} onChange={(event) => { setSource(event.target.value); setCheck(undefined); }} />}
        </Field>
      ) : (
        <p className="muted">
          {t("settings.themes.install.bundle", { file: bundle.file })}{" "}
          <button type="button" className="link" onClick={() => { setBundle(undefined); setCheck(undefined); }}>{t("settings.themes.install.clearBundle")}</button>
        </p>
      )}
      <Field id="themeName" label={t("settings.themes.install.name")} required
        help={existing === undefined || existing.builtin ? undefined : t("settings.themes.install.replaces", { name: existing.displayName })}
        error={name !== "" && !NAME.test(name) ? t("settings.themes.install.badName")
          : existing?.builtin === true ? t("settings.themes.install.builtIn", { name: existing.displayName }) : undefined}>
        {(control) => <input {...control} type="text" autoCapitalize="none" spellCheck={false} placeholder={t("settings.themes.install.namePlaceholder")} value={name} onChange={(event) => { setName(event.target.value.trim()); }} />}
      </Field>
      <div className="row">
        <button type="button" className="secondary" disabled={busy || (bundle === undefined && source.trim() === "")} onClick={() => { void runCheck(); }}>{t("settings.themes.install.check")}</button>
        <button type="submit" disabled={busy || !current || !check.ok || !NAME.test(name) || existing?.builtin === true}>{existing === undefined ? t("settings.themes.install.install") : t("settings.themes.install.replace")}</button>
      </div>
      {error === undefined ? null : <p className="error" role="alert">{error}</p>}
      {done === undefined ? null : <p className="muted" role="status">{done}</p>}
      {check === undefined ? null : check.ok ? (
        <div className="theme-check" aria-label={t("settings.themes.install.result")}>
          <p><i className="fa-solid fa-circle-check" aria-hidden="true" /> {check.modes.length === 0 ? t("settings.themes.install.passed", { name: check.displayName }) : t("settings.themes.install.passedModes", { name: check.displayName, modes: check.modes.join(", ") })}</p>
          <style>{check.previewCss}</style>
          <div className="theme-previews">
            {(check.modes.length === 0 ? [undefined] : check.modes).map((mode) => (
              <div key={mode ?? "default"} className="theme-preview" data-theme-preview={previewName} data-mode={mode}>
                <span className="preview-title">{mode ?? check.displayName}</span>
                <span className="preview-text">{t("settings.themes.install.previewText")}</span>
                <span className="preview-muted">{t("settings.themes.install.previewMuted")}</span>
                <span className="preview-button">{t("settings.themes.install.previewButton")}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="theme-check" role="alert">
          <p className="error">{t("settings.themes.install.failed")}</p>
          <ul>{check.errors.map((problem, index) => <li key={index}>{describe(problem)}</li>)}</ul>
        </div>
      )}
    </form>
  );
}
