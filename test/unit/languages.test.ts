/**
 * Purpose: Unit tests for language selection: Accept-Language parsing and picking a supported language.
 * Dependencies: vitest, src/i18n/languages
 */
import { describe, expect, it } from "vitest";
import { isSupportedLanguage, parseAcceptLanguage, pickLanguage, supportedAmong } from "../../src/i18n/languages.js";

describe("languages", () => {
  it("orders Accept-Language by weight, then position, dropping * and q=0", () => {
    expect(parseAcceptLanguage("fr;q=0.4, de-AT,de;q=0.9, en;q=0.4, *;q=0.1, it;q=0")).toEqual(["de-AT", "de", "fr", "en"]);
    expect(parseAcceptLanguage(undefined)).toEqual([]);
  });

  it("picks the first supported language, matching a region tag's base", () => {
    expect(pickLanguage(["de-AT", "en"])).toBe("de");
    expect(pickLanguage(["fr", "EN-gb"])).toBe("en");
    expect(pickLanguage(["fr", "it"])).toBe("en");
    expect(pickLanguage(["fr", "it"], "de")).toBe("de");
    expect(supportedAmong(["fr"])).toBeUndefined();
  });

  it("knows which codes are supported", () => {
    expect(isSupportedLanguage("de")).toBe(true);
    expect(isSupportedLanguage("de-AT")).toBe(false);
    expect(isSupportedLanguage(null)).toBe(false);
  });
});
