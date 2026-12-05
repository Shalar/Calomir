/**
 * Purpose: Account → Appearance → Cards: solid cards, tinted glass or frosted glass, and how opaque the glass is.
 * Responsibilities: Offer "Theme default" (naming the theme's own look in the mode showing), Solid, Tinted glass and
 *                   Frosted glass; a slider for the glass opacity (60 to 100%) with a way back to the theme's own;
 *                   show each change at once and save it; say when the device asks for less transparency.
 * Public APIs: CardStyleSetting
 * Dependencies: react, react-i18next, ./appearance, ../api/http, ../ui/Field
 * Notes: The slider shows its value while it moves and saves once it settles, so dragging sends one request. A card
 *        choice applies to every theme; "Theme default" follows whatever the chosen theme asks for in each mode.
 */
import { useEffect, useRef, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/http.js";
import { Field } from "../ui/Field.js";
import { applyCards, CARD_OPACITY_CHOICES, themeCards, useAppearance, type CardChoice } from "./appearance.js";

const CHOICES: readonly CardChoice[] = ["theme", "solid", "tinted", "frosted"];
const SAVE_DELAY_MS = 400;
const REDUCED = "(prefers-reduced-transparency: reduce)";

/** Whether the device asks for less transparency (then styles.css shows cards solid whatever is chosen). */
function useReducedTransparency(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia(REDUCED).matches);
  useEffect(() => {
    const query = window.matchMedia(REDUCED);
    const changed = (): void => { setReduced(query.matches); };
    query.addEventListener("change", changed);
    return (): void => { query.removeEventListener("change", changed); };
  }, []);
  return reduced;
}

export function CardStyleSetting(): JSX.Element {
  const { t } = useTranslation();
  const { view, chooseCards } = useAppearance();
  const reduced = useReducedTransparency();
  const [error, setError] = useState<string | undefined>(undefined);
  // Shown at once while a save is on its way (or while the slider settles); the server's answer then replaces it.
  const [pending, setPending] = useState<{ readonly card: CardChoice | null; readonly opacity: number | null } | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => (): void => { clearTimeout(timer.current); }, []);

  const own = pending ?? { card: view.preference?.card ?? null, opacity: view.preference?.cardOpacity ?? null };
  const theme = view.themes.find((candidate) => candidate.name === view.effective.theme);
  const themeOwn = themeCards(theme, view.effective.mode);
  const choice: CardChoice = own.card ?? "theme";
  const glass = choice === "theme" ? themeOwn.glass : choice;
  const opacity = own.opacity ?? themeOwn.opacity;

  const save = (card: CardChoice | null, nextOpacity: number | null): void => {
    setError(undefined);
    setPending({ card, opacity: nextOpacity });
    applyCards(card ?? "theme", nextOpacity);
    chooseCards(card, nextOpacity).catch((caught: unknown) => {
      setError(errorText(caught));
      applyCards(view.effective.card, view.effective.cardOpacity);
    }).finally(() => { setPending(undefined); });
  };
  const slide = (value: number): void => {
    setPending({ card: own.card, opacity: value });
    applyCards(choice, value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { save(own.card, value); }, SAVE_DELAY_MS);
  };
  const look = themeOwn.glass === "solid"
    ? t("appearance.cards.solid")
    : t("appearance.cards.glassLook", { mode: t(`appearance.cards.${themeOwn.glass}`), opacity: themeOwn.opacity });

  return (
    <div className="card choice-group" role="radiogroup" aria-labelledby="appearance-cards">
      <h2 id="appearance-cards" className="choice-heading">{t("appearance.cards.title")}</h2>
      <p className="muted">{t("appearance.cards.intro")}</p>
      <div className="mode-choices">
        {CHOICES.map((candidate) => (
          <label key={candidate} className="choice-row">
            <input type="radio" name="cards" checked={choice === candidate} onChange={() => { save(candidate === "theme" ? null : candidate, own.opacity); }} />
            <span>{candidate === "theme" ? t("appearance.cards.themeDefaultIs", { look }) : t(`appearance.cards.${candidate}`)}</span>
          </label>
        ))}
      </div>
      <Field id="appearance-card-opacity" label={t("appearance.cards.opacity")} help={t("appearance.cards.opacityHelp")} className="card-opacity">
        {(control) => (
          <span className="row">
            <input {...control} type="range" min={CARD_OPACITY_CHOICES[0]} max={CARD_OPACITY_CHOICES.at(-1)} step={5} value={opacity}
              disabled={glass === "solid"} aria-valuetext={t("appearance.cards.opacityValue", { value: opacity })}
              onChange={(event) => { slide(Number(event.target.value)); }} />
            <output htmlFor={control.id}>{t("appearance.cards.opacityValue", { value: opacity })}</output>
          </span>
        )}
      </Field>
      {own.opacity === null ? null : (
        <button type="button" className="secondary small" onClick={() => { clearTimeout(timer.current); save(own.card, null); }}>
          {t("appearance.cards.themeOpacity", { value: themeOwn.opacity })}
        </button>
      )}
      {reduced ? <p className="muted">{t("appearance.cards.reduced")}</p> : null}
      {error === undefined ? null : <p className="error" role="alert">{error}</p>}
    </div>
  );
}
