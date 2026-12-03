/**
 * Purpose: Runs the server's theme checks while the builder edits, and places each problem on its field.
 * Responsibilities: Run the check (the document to POST /api/admin/themes/check, or a bundle to .../bundle/check) after
 *                   a short pause (only the newest answer counts), and turn the engine's problems into translated messages per mode and token; a
 *                   contrast problem is shown on both colours of the pair.
 * Public APIs: useThemeCheck, BuilderCheck, ThemeProblem, ThemeCheckResult, placeProblems, PlacedProblems
 * Dependencies: react, i18next (TFunction), ../../api/http
 * Notes: The server's theme engine does every check again on install; this is only to show problems early. Engine
 *        messages are inert ASCII; a contrast message is read for its background token and ratio, and anything that
 *        can't be placed is kept to list apart.
 */
import { useEffect, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { errorText } from "../../api/http.js";

export interface ThemeProblem {
  readonly message: string;
  readonly pointer?: string;
  readonly tokenPath?: string;
  readonly variant?: string;
}

export interface ThemeCheckResult {
  readonly ok: boolean;
  readonly errors: readonly ThemeProblem[];
  readonly warnings: readonly ThemeProblem[];
  readonly previewCss: string;
}

export interface BuilderCheck {
  readonly result: ThemeCheckResult | undefined;
  readonly checking: boolean;
  /** The check couldn't run (network, permissions). */
  readonly failure: string | undefined;
}

/** Problems by mode and token path, plus those that can't be placed on a field. */
export interface PlacedProblems {
  readonly fields: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly other: readonly ThemeProblem[];
}

const CONTRAST = /^([a-z0-9.-]+) on ([a-z0-9.-]+) has a contrast ratio of ([0-9.]+):1.* the minimum is ([0-9.]+):1/;

/** The mode a problem is about ("mode=light" → "light"); a theme with one look has no variant. */
function modeOf(problem: ThemeProblem, fallback: string): string {
  return /(?:^|,)mode=([a-z]+)/.exec(problem.variant ?? "")?.[1] ?? fallback;
}

export function placeProblems(problems: readonly ThemeProblem[], t: TFunction, label: (path: string) => string, fallbackMode: string): PlacedProblems {
  const fields: Record<string, Record<string, string>> = {};
  const other: ThemeProblem[] = [];
  const put = (mode: string, path: string, text: string): void => {
    fields[mode] = { ...(fields[mode] ?? {}), [path]: fields[mode]?.[path] ?? text };
  };
  for (const problem of problems) {
    const mode = modeOf(problem, fallbackMode);
    const contrast = CONTRAST.exec(problem.message);
    if (contrast !== null) {
      const [, foreground = "", background = "", ratio = "", minimum = ""] = contrast;
      put(mode, foreground, t("settings.themes.builder.lowContrast", { other: label(background), ratio, minimum }));
      put(mode, background, t("settings.themes.builder.lowContrast", { other: label(foreground), ratio, minimum }));
    } else if (problem.tokenPath !== undefined) {
      put(mode, problem.tokenPath, t("settings.themes.builder.invalidValue"));
    } else {
      other.push(problem);
    }
  }
  return { fields, other };
}

/**
 * Runs `run` (a check request) about 400 ms after `key` last changed; only the newest answer counts. `key` names
 * what's checked (the document and the chosen images), so an unchanged theme isn't checked again.
 */
export function useThemeCheck(key: string, run: () => Promise<ThemeCheckResult>): BuilderCheck {
  const [state, setState] = useState<BuilderCheck>({ result: undefined, checking: true, failure: undefined });
  const latest = useRef(0);
  const runner = useRef(run);
  runner.current = run;
  useEffect(() => {
    const ticket = ++latest.current;
    setState((previous) => ({ ...previous, checking: true }));
    const timer = window.setTimeout(() => {
      runner.current()
        .then((result) => { if (ticket === latest.current) { setState({ result, checking: false, failure: undefined }); } })
        .catch((caught: unknown) => { if (ticket === latest.current) { setState((previous) => ({ ...previous, checking: false, failure: errorText(caught) })); } });
    }, 400);
    return (): void => { window.clearTimeout(timer); };
  }, [key]);
  return state;
}
