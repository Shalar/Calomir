/**
 * Purpose: Unit tests for language selection: Accept-Language parsing and picking a supported language.
 * Dependencies: vitest, src/i18n/languages
 */
import { describe, expect, it } from "vitest";
import { isSupportedLanguage, languageName, parseAcceptLanguage, pickLanguage, resolveLanguage, supportedAmong } from "../../src/i18n/languages.js";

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

  it("resolves a choice, then Automatic, the same way everywhere, and says why", () => {
    // A German choice wins over an English device.
    expect(resolveLanguage("de", ["en-US"], "en")).toEqual({ code: "de", source: "chosen" });
    // Back to Automatic (null): the device's language again, not the old choice.
    expect(resolveLanguage(null, ["en-US", "de"], "de")).toEqual({ code: "en", source: "device" });
    // A device that lists German first gets German, which the Profile tab now explains.
    expect(resolveLanguage(null, ["de-DE", "en-US"], "en")).toEqual({ code: "de", source: "device" });
    // No supported device language: the instance default.
    expect(resolveLanguage(null, ["fr", "it"], "de")).toEqual({ code: "de", source: "default" });
    expect(resolveLanguage("xx", [], "nonsense")).toEqual({ code: "en", source: "default" });
    expect(languageName("de")).toBe("Deutsch");
  });
});
