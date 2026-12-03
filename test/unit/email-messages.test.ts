/**
 * Purpose: Unit tests for the emails' wording.
 * Responsibilities: Every supported language has every message; links and names are filled in; an unknown language
 *                   falls back to English.
 * Dependencies: vitest, src/email/email-messages, src/i18n/languages
 */
import { describe, expect, it } from "vitest";
import { EMAIL_LANGUAGES, emailMessage, type EmailKind } from "../../src/email/email-messages.js";
import { SUPPORTED_LANGUAGES } from "../../src/i18n/languages.js";

const KINDS: readonly EmailKind[] = ["verify", "change", "changedNotice", "reset", "test", "link"];

describe("email messages", () => {
  it("exist in every supported language, with the link and names filled in", () => {
    expect(EMAIL_LANGUAGES.sort()).toEqual(SUPPORTED_LANGUAGES.map((language) => language.code).sort());
    for (const { code } of SUPPORTED_LANGUAGES) {
      for (const kind of KINDS) {
        const message = emailMessage(kind, code, { name: "Ann", instance: "Home Lab", link: "https://dash.example.com/x?token=abc", email: "new@example.com" });
        expect(message.subject).toContain("Home Lab");
        expect(message.text).toContain("Ann");
        if (kind === "verify" || kind === "change" || kind === "reset" || kind === "link") {
          expect(message.text).toContain("https://dash.example.com/x?token=abc");
        }
      }
    }
  });

  it("falls back to English for an unknown language", () => {
    expect(emailMessage("test", "xx", { name: "Ann", instance: "Lab" }).subject).toBe("Test email from Lab");
  });
});
