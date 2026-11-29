/**
 * Purpose: The one way an email address is accepted from a request.
 * Responsibilities: Trim, lowercase and validate, so stored addresses compare reliably (linking at sign-in,
 *                   uniqueness among local users).
 * Public APIs: emailAddressSchema, sameEmail
 * Dependencies: zod, ./email-pattern (the pattern, shared with the browser)
 * Notes: Lowercasing the local part is technically lossy, but no mail provider people use treats case as meaningful.
 */
import { z } from "zod";
import { EMAIL_PATTERN } from "./email-pattern.js";

export const emailAddressSchema = z.string().trim().toLowerCase().pipe(z.email({ pattern: EMAIL_PATTERN, error: "Enter a valid email address." }).max(320));

export function sameEmail(left: string | null | undefined, right: string | null | undefined): boolean {
  if (left == null || right == null) {
    return false;
  }
  return left.toLowerCase() === right.toLowerCase();
}
