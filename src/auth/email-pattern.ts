/**
 * Purpose: The rule for what counts as an email address, with no dependencies.
 * Responsibilities: One pattern used by the server's schema (./email-address) and by the browser (setup
 *                   wizard), so both accept exactly the same addresses.
 * Public APIs: EMAIL_PATTERN, isEmailAddress
 * Dependencies: none (kept free of zod so the frontend can import it cheaply)
 * Notes: The same practical pattern zod uses by default: dot-separated name parts of letters, digits and
 *        _ ' + -; a domain of labels and a top-level domain of 2+ letters. Quoted names and IP-address
 *        domains are refused on purpose.
 */

export const EMAIL_PATTERN = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

/** True for an address within 320 characters that matches EMAIL_PATTERN (surrounding spaces ignored). */
export function isEmailAddress(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length <= 320 && EMAIL_PATTERN.test(trimmed);
}
