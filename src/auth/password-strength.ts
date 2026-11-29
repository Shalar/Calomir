/**
 * Purpose: Estimates how hard a password is to guess (zxcvbn), on the server and in the browser.
 * Responsibilities: Score a password 0–4 against common-password, English and keyboard-pattern lists plus the
 *                   user's own details, and give a plain-language warning and suggestions.
 * Public APIs: PasswordStrength, StrengthResult, STRENGTH_LABELS
 * Dependencies: @zxcvbn-ts/core, @zxcvbn-ts/language-common, @zxcvbn-ts/language-en (no Node or DOM APIs,
 *               so the frontend imports this file too, loaded on demand because the word lists are large)
 * Notes: The server's score is the one that counts; the browser's meter is the same code, for feedback.
 */
import { ZxcvbnFactory } from "@zxcvbn-ts/core";
import { adjacencyGraphs, dictionary as commonWords } from "@zxcvbn-ts/language-common";
import { dictionary as englishWords, translations } from "@zxcvbn-ts/language-en";

/** Names for scores 0–4, as shown to users and admins. */
export const STRENGTH_LABELS = ["Very weak", "Weak", "Fair", "Strong", "Very strong"] as const;

export interface StrengthResult {
  /** 0 (very weak) to 4 (very strong). */
  readonly score: number;
  readonly warning: string | null;
  readonly suggestions: readonly string[];
}

export class PasswordStrength {
  private readonly factory = new ZxcvbnFactory({
    dictionary: { ...commonWords, ...englishWords },
    graphs: adjacencyGraphs,
    translations,
  });

  /** `userInputs` (username, display name, …) count as easy guesses. Only the first 256 characters are scored. */
  public check(password: string, userInputs: readonly string[] = []): StrengthResult {
    const result = this.factory.check(password.slice(0, 256), PasswordStrength.guessesFrom(userInputs));
    return {
      score: result.score,
      warning: result.feedback.warning === "" ? null : result.feedback.warning,
      suggestions: result.feedback.suggestions,
    };
  }

  /** Each detail as typed, without spaces or punctuation, and word by word ("Dana Winterbourne" → danawinterbourne, dana, winterbourne). */
  private static guessesFrom(userInputs: readonly string[]): string[] {
    const guesses = new Set<string>();
    for (const input of userInputs) {
      const lower = input.trim().toLowerCase();
      if (lower === "") {
        continue;
      }
      guesses.add(lower);
      guesses.add(lower.replace(/[^\p{L}\p{N}]+/gu, ""));
      for (const word of lower.split(/[^\p{L}\p{N}]+/u)) {
        if (word.length >= 3) {
          guesses.add(word);
        }
      }
    }
    return [...guesses].filter((guess) => guess !== "");
  }
}
