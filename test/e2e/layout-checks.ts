/**
 * Purpose: Layout rules every page and dialog must keep on desktops, tablets and phones, checked in the browser.
 * Responsibilities: layoutProblems(page or frame, touch) reports, as readable lines: anything that scrolls sideways (the page,
 *                   a table's or panel's own scroll area); text squeezed to a letter or two a line; text clipped
 *                   without an ellipsis; controls cut off by the screen's edge or covered by something else; one-line
 *                   fields and dropdowns stretched tall; cards stacked one above the other that aren't 16px apart; and,
 *                   on touch screens, buttons too small to tap.
 * Public APIs: layoutProblems, ALLOWED_SCROLLERS
 * Dependencies: @playwright/test (Page)
 * Notes: The rules are general on purpose: they catch the next squeezed column, not only the last one. A part that is
 *        meant to scroll sideways is listed in ALLOWED_SCROLLERS with the reason. Hidden and off-screen elements (a
 *        closed drawer, an inactive pane) are skipped.
 */
import type { Frame, Page } from "@playwright/test";

/** Selectors of parts meant to scroll sideways, with why. */
export const ALLOWED_SCROLLERS: Readonly<Record<string, string>> = {
  ".access-table-wrap": "a widget's access grid has a column per permission and a row per group; it scrolls on narrow screens",
  ".graph-wrap": "the groups graph is a drawing that can be wider than the screen",
  ".section-tabs": "on a phone, Settings' sections are one line that scrolls sideways instead of wrapping over the page",
  ".page-tabs": "on a phone, a section's pages are one line that scrolls sideways instead of wrapping over the page",
};

/** The space between cards stacked one above the other, everywhere. */
const CARD_GAP = 16;

/** WCAG 2.5.8's minimum target size, for buttons on touch screens. */
const MIN_TARGET = 24;

/** The problems in `target`: a page, or one of its frames (a widget's). */
export async function layoutProblems(target: Page | Frame, touch: boolean): Promise<string[]> {
  return target.evaluate(([allowed, minTarget, isTouch, cardGap]) => {
    const problems: string[] = [];
    const describe = (element: Element): string => {
      const label = (element.getAttribute("aria-label") ?? element.textContent).trim().replace(/\s+/g, " ").slice(0, 40);
      const classes = typeof element.className === "string" && element.className !== "" ? `.${element.className.trim().split(/\s+/).join(".")}` : "";
      return `<${element.tagName.toLowerCase()}${classes}>${label === "" ? "" : ` "${label}"`}`;
    };
    const visible = (element: Element): boolean => {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) {
        return false;
      }
      const style = getComputedStyle(element);
      if (style.visibility === "hidden" || style.display === "none" || element.closest("[hidden], [inert], [aria-hidden='true']") !== null) {
        return false;
      }
      // Text for screen readers only (.sr-only): hidden from view on purpose.
      if (element.closest(".sr-only") !== null || (box.width <= 1 && box.height <= 1)) {
        return false;
      }
      // Off to the side, like a closed drawer.
      return box.right > 0 && box.left < window.innerWidth;
    };
    const isAllowed = (element: Element): boolean => allowed.some((selector) => element.matches(selector) || element.closest(selector) !== null);

    // 1. Nothing scrolls sideways: the page, or any part with its own scroll area.
    const scrollers = [document.documentElement, ...[...document.querySelectorAll("body *")].filter((element) => {
      const style = getComputedStyle(element);
      return (style.overflowX === "auto" || style.overflowX === "scroll") && visible(element);
    })];
    for (const scroller of scrollers) {
      if (scroller.scrollWidth > scroller.clientWidth + 1 && !isAllowed(scroller)) {
        problems.push(`scrolls sideways (${String(scroller.scrollWidth)}px in ${String(scroller.clientWidth)}px): ${describe(scroller)}`);
      }
    }

    // 2. Text squeezed to a letter or two a line, and 3. text clipped without an ellipsis.
    for (const element of document.querySelectorAll("body *")) {
      if (!visible(element) || element.closest("svg") !== null) {
        continue;
      }
      const ownText = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent ?? "").join("").trim();
      if (ownText.length < 4) {
        continue;
      }
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      const fontSize = parseFloat(style.fontSize) || 16;
      const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.3;
      const longestWord = Math.max(...ownText.split(/\s+/).map((word) => word.length));
      if (longestWord >= 4 && box.width < fontSize * 2.5 && box.height > lineHeight * 2.5) {
        problems.push(`text squeezed to ${String(Math.round(box.width))}px wide: ${describe(element)}`);
      }
      const clips = (style.overflowX === "hidden" || style.overflowX === "clip") && style.textOverflow !== "ellipsis";
      if (clips && element.scrollWidth > element.clientWidth + 1 && !isAllowed(element)) {
        problems.push(`text clipped (${String(element.scrollWidth)}px in ${String(element.clientWidth)}px): ${describe(element)}`);
      }
    }

    // Cards stacked one above the other in the same container are 16px apart (CARD_GAP), on every page.
    const outerCards = [...document.querySelectorAll(".card")].filter((card) => !card.classList.contains("dialog") && card.parentElement?.closest(".card") === null && visible(card));
    for (const card of outerCards) {
      const previous = card.previousElementSibling;
      if (previous === null || !outerCards.includes(previous)) {
        continue;
      }
      const above = previous.getBoundingClientRect();
      const below = card.getBoundingClientRect();
      const gap = Math.round(below.top - above.bottom);
      // Side by side (a grid row) isn't stacking.
      if (below.top >= above.bottom - 1 && Math.abs(gap - cardGap) > 1) {
        problems.push(`cards ${String(gap)}px apart instead of ${String(cardGap)}px: ${describe(previous)} and ${describe(card)}`);
      }
    }

    // 4. Controls on screen and not covered, and 5. big enough to tap on touch screens.
    const controls = [...document.querySelectorAll("button, a[href], input:not([type='hidden']), select, textarea, [role='tab']")].filter(visible);
    for (const control of controls) {
      const box = control.getBoundingClientRect();
      const scrolling = scrollers.find((scroller) => scroller !== document.documentElement && scroller.contains(control));
      if (scrolling === undefined && (box.left < -1 || box.right > window.innerWidth + 1)) {
        problems.push(`cut off by the screen's edge (${String(Math.round(box.left))}..${String(Math.round(box.right))} of ${String(window.innerWidth)}px): ${describe(control)}`);
        continue;
      }
      const x = Math.min(Math.max(box.left + box.width / 2, 0), window.innerWidth - 1);
      const y = box.top + box.height / 2;
      if (y >= 0 && y < window.innerHeight) {
        const top = document.elementFromPoint(x, y);
        const covered = top !== null && top !== control && !control.contains(top) && !top.contains(control) && control.closest("label") !== top.closest("label");
        if (covered && top.closest("label, .switch") === null) {
          problems.push(`covered by ${describe(top)}: ${describe(control)}`);
        }
      }
      // A one-line field or dropdown stretched tall (row rules once turned a flex basis into a height).
      const oneLine = (control instanceof HTMLInputElement && !["checkbox", "radio", "range", "color", "file"].includes(control.type)) || (control instanceof HTMLSelectElement && !control.multiple);
      if (oneLine && box.height > 60) {
        problems.push(`one-line field ${String(Math.round(box.height))}px tall: ${describe(control)}`);
      }
      const inlineLink = control.tagName === "A" && getComputedStyle(control).display === "inline";
      const tiny = control instanceof HTMLInputElement && (control.type === "checkbox" || control.type === "radio");
      if (isTouch && !inlineLink && !tiny && (box.width < minTarget || box.height < minTarget)) {
        problems.push(`too small to tap (${String(Math.round(box.width))}×${String(Math.round(box.height))}px): ${describe(control)}`);
      }
    }
    return [...new Set(problems)];
  }, [Object.keys(ALLOWED_SCROLLERS), MIN_TARGET, touch, CARD_GAP] as const);
}
