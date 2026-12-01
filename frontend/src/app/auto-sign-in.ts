/**
 * Purpose: The browser's side of automatic sign-in and signing out.
 * Responsibilities: Say whether this page load may try automatic sign-in (once per browser session; not after a
 *                   sign-in error, after signing out, or at /signin?local); remember that it was tried; sign out,
 *                   following the provider's end-session URL when the server returns one.
 * Public APIs: mayTryAutoSignIn, markAutoSignInTried, signOut
 * Dependencies: ../api/http
 * Notes: The server enforces the same rules with a session cookie; this only saves a pointless round trip.
 */
import { postJson } from "../api/http.js";

const FLAG = "calomir.autoSignIn";

export function mayTryAutoSignIn(): boolean {
  const params = new URLSearchParams(window.location.search);
  if (params.has("signin_error") || params.has("signed_out") || params.has("local")) {
    return false;
  }
  try {
    return window.sessionStorage.getItem(FLAG) === null;
  } catch {
    return true;
  }
}

export function markAutoSignInTried(): void {
  try {
    window.sessionStorage.setItem(FLAG, "tried");
  } catch {
    // Storage blocked: the server's cookie still stops a second attempt.
  }
}

/** Signs out; resolves true when the browser is being sent to the provider to sign out there too. */
export async function signOut(): Promise<boolean> {
  markAutoSignInTried();
  const result = await postJson<{ endSessionUrl?: string }>("/api/auth/logout", {}).catch(() => ({ endSessionUrl: undefined }));
  if (typeof result.endSessionUrl === "string") {
    window.location.assign(result.endSessionUrl);
    return true;
  }
  return false;
}
