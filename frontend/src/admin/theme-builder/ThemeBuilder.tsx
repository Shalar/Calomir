/**
 * Purpose: The theme builder: make a theme in Settings → Appearance → Themes without writing design-token JSON.
 * Responsibilities: Start from a theme's values and images (the built-in one for "New theme", or the one being
 *                   copied), edit every token per mode (the backdrop's gradient and image, and the theme icon, too)
 *                   with a live preview and the server's checks shown next to each field, choose dark and light or one
 *                   look, install the result under a name (asking before replacing one) and download it as a bundle.
 * Public APIs: ThemeBuilder
 * Dependencies: react, react-i18next, ../../api/http, ../../ui/ConfirmDialog, ../../ui/Field, ./builder-model,
 *               ./builder-tokens, ./builder-bundle, ./BuilderFields, ./BackdropEditor, ./ThemeBuilderPreview,
 *               ./use-theme-check
 * Notes: The builder only writes a theme document (a .zip bundle when it uses images); the server checks it on every
 *        change and again on install. The check runs under a fixed draft name so it never touches an installed theme;
 *        the preview shows chosen images through blob URLs.
 */
import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { BuilderImageFile, BuilderValues } from "../../../../src/themes/builder-values.js";
import { errorText, getJson, postJson } from "../../api/http.js";
import type { ThemeSummary } from "../../app/appearance.js";
import { ConfirmDialog } from "../../ui/ConfirmDialog.js";
import { Field } from "../../ui/Field.js";
import { fromValues, ONE_LOOK, toDocument, withModes, withValue, type BuilderTheme } from "./builder-model.js";
import { BUILDER_GROUPS, BUILDER_TOKENS } from "./builder-tokens.js";
import { buildBundle, previewCssWithImages, toBase64, usedImageFiles, type BuilderImages } from "./builder-bundle.js";
import { BackdropEditor, IconEditor } from "./BackdropEditor.js";
import { TokenField } from "./BuilderFields.js";
import { ThemeBuilderPreview } from "./ThemeBuilderPreview.js";
import { placeProblems, useThemeCheck, type ThemeCheckResult } from "./use-theme-check.js";

const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const DRAFT = "builder-draft";
/** Groups edited here; the backdrop and icon have their own editors. */
const EDITED_GROUPS = BUILDER_GROUPS.filter((group) => group !== "backdrop" && group !== "icon");

/** Blob URLs for the chosen images, revoked when they change. */
function useImageUrls(images: BuilderImages): Readonly<Partial<Record<BuilderImageFile, string>>> {
  const [urls, setUrls] = useState<Partial<Record<BuilderImageFile, string>>>({});
  useEffect(() => {
    const created: Partial<Record<BuilderImageFile, string>> = {};
    for (const [file, image] of Object.entries(images) as [BuilderImageFile, { readonly blob: Blob }][]) {
      created[file] = URL.createObjectURL(image.blob);
    }
    setUrls(created);
    return (): void => { Object.values(created).forEach((url) => { URL.revokeObjectURL(url); }); };
  }, [images]);
  return urls;
}

function download(bytes: Uint8Array, file: string): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
  const link = window.document.createElement("a");
  link.href = url;
  link.download = file;
  link.click();
  window.setTimeout(() => { URL.revokeObjectURL(url); }, 1000);
}

function Editor(props: { readonly start: BuilderTheme; readonly startImages: BuilderImages; readonly from: string; readonly installed: readonly ThemeSummary[]; readonly onClose: () => void; readonly onInstalled: (name: string) => Promise<void> }): JSX.Element {
  const { t } = useTranslation();
  const [theme, setTheme] = useState(props.start);
  const [name, setName] = useState(props.from === "calomir" ? "" : `${props.from}-copy`.slice(0, 64));
  const [mode, setMode] = useState(props.start.modes[0] ?? ONE_LOOK);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [images, setImages] = useState<BuilderImages>(props.startImages);
  const nextImageId = useRef(Object.keys(props.startImages).length + 1);
  const document = useMemo(() => toDocument(theme), [theme]);
  const used = usedImageFiles(theme);
  const missingImage = used.some((file) => images[file] === undefined);
  const bundleData = async (): Promise<string> => toBase64(await buildBundle(document, theme, images));
  const check = useThemeCheck(JSON.stringify({ document, images: used.map((file) => `${file}:${String(images[file]?.id ?? "")}`) }), async () => (used.length === 0
    ? postJson<ThemeCheckResult>("/api/admin/themes/check", { name: DRAFT, document })
    : postJson<ThemeCheckResult>("/api/admin/themes/bundle/check", { name: DRAFT, data: await bundleData() })));
  // A theme with problems has no preview CSS; keep showing the last one that passed.
  const [previewCss, setPreviewCss] = useState("");
  const freshCss = check.result?.previewCss ?? "";
  useEffect(() => { if (freshCss !== "") { setPreviewCss(freshCss); } }, [freshCss]);
  const imageUrls = useImageUrls(images);
  const shownCss = useMemo(() => previewCssWithImages(previewCss, DRAFT, imageUrls), [previewCss, imageUrls]);
  const onImage = (file: BuilderImageFile, blob: Blob | undefined): void => {
    const others = Object.fromEntries(Object.entries(images).filter(([candidate]) => candidate !== file)) as BuilderImages;
    setImages(blob === undefined ? others : { ...others, [file]: { blob, id: nextImageId.current++ } });
  };
  const label = (path: string): string => t(`settings.themes.builder.tokens.${path}`, { defaultValue: path });
  const problems = placeProblems([...(check.result?.errors ?? []), ...(check.result?.warnings ?? [])], t, label, theme.modes[0] ?? ONE_LOOK);
  const existing = props.installed.find((candidate) => candidate.name === name);
  const current = theme.modes.includes(mode) ? mode : theme.modes[0] ?? ONE_LOOK;
  const nameProblem = name === "" ? t("settings.themes.builder.nameNeeded") : !NAME.test(name) ? t("settings.themes.install.badName") : existing?.builtin === true ? t("settings.themes.install.builtIn", { name: existing.displayName }) : undefined;

  const install = async (): Promise<void> => {
    setBusy(true);
    setFailure(undefined);
    try {
      if (used.length === 0) {
        await postJson("/api/admin/themes", { name, document });
      } else {
        await postJson("/api/admin/themes/bundle", { name, data: await bundleData() });
      }
      await props.onInstalled(name);
    } catch (caught: unknown) {
      setFailure(errorText(caught));
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <section className="page theme-builder" aria-label={t("settings.themes.builder.title")}>
      <div className="builder-top">
        <h1>{t("settings.themes.builder.title")}</h1>
        <button type="button" className="secondary" onClick={props.onClose}>{t("settings.themes.builder.back")}</button>
      </div>
      <div className="card builder-identity">
        <Field id="builder-display-name" label={t("settings.themes.builder.displayName")}>
          {(control) => <input {...control} type="text" maxLength={128} value={theme.displayName} onChange={(event) => { setTheme({ ...theme, displayName: event.target.value }); }} />}
        </Field>
        <Field id="builder-name" label={t("settings.themes.install.name")} help={t("settings.themes.builder.nameHelp")} error={name === "" ? undefined : nameProblem}>
          {(control) => <input {...control} type="text" autoCapitalize="none" spellCheck={false} maxLength={64} value={name} onChange={(event) => { setName(event.target.value.trim()); }} />}
        </Field>
        <fieldset className="builder-modes">
          <legend>{t("settings.themes.builder.modes")}</legend>
          <label className="inline"><input type="radio" name="builder-modes" checked={theme.modes.length === 2} onChange={() => { setTheme(withModes(theme, true)); setMode("dark"); }} /> {t("settings.themes.builder.twoModes")}</label>
          <label className="inline"><input type="radio" name="builder-modes" checked={theme.modes.length === 1} onChange={() => { setTheme(withModes(theme, false)); setMode(ONE_LOOK); }} /> {t("settings.themes.builder.oneLook")}</label>
        </fieldset>
      </div>
      <div className="builder-layout">
        <div className="builder-fields">
          {theme.modes.length === 2 ? (
            <div className="builder-mode-switch" role="radiogroup" aria-label={t("settings.themes.builder.editing")}>
              {theme.modes.map((candidate) => (
                <label key={candidate} className={`inline${candidate === current ? " selected" : ""}`}>
                  <input type="radio" name="builder-editing" checked={candidate === current} onChange={() => { setMode(candidate); }} />
                  {t("settings.themes.builder.editMode", { mode: t(`settings.branding.modes.${candidate === "light" ? "light" : "dark"}`) })}
                </label>
              ))}
            </div>
          ) : null}
          {EDITED_GROUPS.map((group) => (
            <div key={group} className="card builder-group">
              <h2>{t(`settings.themes.builder.groups.${group}`)}</h2>
              {BUILDER_TOKENS.filter((token) => token.group === group).map((token) => (
                <TokenField key={token.path} token={token} value={theme.values[current]?.[token.path]} error={problems.fields[current]?.[token.path]}
                  onChange={(value) => { setTheme(withValue(theme, current, token.path, value)); }} />
              ))}
            </div>
          ))}
          <BackdropEditor theme={theme} mode={current} images={images} errors={problems.fields[current] ?? {}} onImage={onImage}
            onValue={(path, value) => { setTheme(withValue(theme, current, path, value)); }} />
          <IconEditor theme={theme} mode={current} images={images} errors={problems.fields[current] ?? {}} onImage={onImage}
            onValue={(path, value) => { setTheme(withValue(theme, current, path, value)); }} />
        </div>
        <div className="builder-side">
          <ThemeBuilderPreview name={DRAFT} css={shownCss} modes={theme.modes} current={current} />
          <div className="card builder-status" role="status">
            {check.checking ? <p className="muted">{t("settings.themes.builder.checking")}</p>
              : check.failure !== undefined ? <p className="error">{check.failure}</p>
              : check.result?.ok === true ? <p><i className="fa-solid fa-circle-check" aria-hidden="true" /> {t("settings.themes.builder.passes")}</p>
              : <p className="error">{t("settings.themes.builder.problems", { count: (check.result?.errors.length ?? 0) })}</p>}
            {problems.other.length === 0 ? null : <ul>{problems.other.map((problem, index) => <li key={index}>{problem.message}</li>)}</ul>}
            {failure === undefined ? null : <p className="error" role="alert">{failure}</p>}
            <div className="builder-actions">
              <button type="button" disabled={busy || check.checking || check.result?.ok !== true || missingImage || nameProblem !== undefined}
                onClick={() => { if (existing === undefined) { void install(); } else { setConfirming(true); } }}>
                {existing === undefined ? t("settings.themes.install.install") : t("settings.themes.install.replace")}
              </button>
              <button type="button" className="secondary" disabled={busy || check.checking || check.result?.ok !== true || missingImage}
                onClick={() => { void buildBundle(document, theme, images).then((bytes) => { download(bytes, `${NAME.test(name) ? name : "theme"}.theme.zip`); }); }}>
                {t("settings.themes.builder.export")}
              </button>
            </div>
          </div>
        </div>
      </div>
      {confirming && existing !== undefined ? (
        <ConfirmDialog title={t("settings.themes.builder.replaceTitle", { name: existing.displayName })} message={t("settings.themes.builder.replaceMessage")} confirmLabel={t("settings.themes.install.replace")}
          onCancel={() => { setConfirming(false); }} onConfirm={async () => { await install(); return true; }} />
      ) : null}
    </section>
  );
}

/** Loads the starting theme, then shows the editor. */
export function ThemeBuilder(props: { readonly from: string; readonly installed: readonly ThemeSummary[]; readonly onClose: () => void; readonly onInstalled: (name: string) => Promise<void> }): JSX.Element {
  const { t } = useTranslation();
  const [start, setStart] = useState<{ readonly theme: BuilderTheme; readonly images: BuilderImages } | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const load = async (): Promise<void> => {
      const values = await getJson<BuilderValues>(`/api/admin/themes/${encodeURIComponent(props.from)}/values`);
      // The copied theme's own images, so the copy keeps them.
      const images: Partial<Record<BuilderImageFile, { readonly blob: Blob; readonly id: number }>> = {};
      let id = 1;
      for (const [file, url] of Object.entries(values.images) as [BuilderImageFile, string][]) {
        const response = await fetch(url, { credentials: "same-origin" });
        if (response.ok) {
          images[file] = { blob: await response.blob(), id: id++ };
        }
      }
      const displayName = props.from === "calomir" ? t("settings.themes.builder.newName") : t("settings.themes.builder.copyOf", { name: values.displayName });
      if (live) {
        setStart({ theme: fromValues(values, displayName), images });
      }
    };
    load().catch((caught: unknown) => { if (live) { setError(errorText(caught)); } });
    return (): void => { live = false; };
  }, [props.from, t]);
  if (start === undefined) {
    return <section className="page"><p className={error === undefined ? "muted" : "error"} role={error === undefined ? undefined : "alert"}>{error ?? t("common.loading")}</p></section>;
  }
  return <Editor start={start.theme} startImages={start.images} from={props.from} installed={props.installed} onClose={props.onClose} onInstalled={props.onInstalled} />;
}
