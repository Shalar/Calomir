/**
 * Purpose: Finds what in a widget's files would let it reach the network through the browser's own lookups, which no
 *          Content-Security-Policy covers: connection hints (<link rel="preconnect">, rel="dns-prefetch"), and frames
 *          made from inline HTML (srcdoc), whose page has none of Calomir's bootstrap.
 * Responsibilities: Read a file's text the way a browser or a script would (HTML character references, JavaScript
 *                   and CSS escapes decoded) and name the first refused word in it.
 * Public APIs: refusedWordIn, REFUSAL_REASONS
 * Dependencies: none
 * Notes: Pure. Why: a widget can put data in a host name, and the browser's lookup of it reaches whoever runs that
 *        domain's DNS servers. Firefox looks up a preconnect's host even under the widget's CSP and with DNS
 *        prefetching turned off, and a srcdoc frame loads under frame-src 'none'. This catches what's written in a
 *        package (checked at install, and again when a file is served, for packages installed before); a value built
 *        while the widget runs is refused by the bootstrap (widget-ui.controller). "srcdoc" is only refused in pages:
 *        libraries name the attribute in their scripts.
 */

/** Why each refused word is refused, for the admin's upload screen. */
export const REFUSAL_REASONS: Readonly<Record<string, string>> = {
  "preconnect": "it asks the browser to connect to another site (preconnect), which widgets may not do",
  "dns-prefetch": "it asks the browser to look up another site (dns-prefetch), which widgets may not do",
  "srcdoc": "it makes a frame from inline HTML (srcdoc), which widgets may not do",
};

const SCRIPT_WORDS = /preconnect|dns-prefetch/i;
const PAGE_WORDS = /preconnect|dns-prefetch|srcdoc/i;

const fromCode = (code: number): string => (code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "");

/** The text with HTML character references and JavaScript and CSS escapes decoded. */
function plain(text: string): string {
  return text
    .replace(/&#x([0-9a-f]{1,8});?/gi, (_all, hex: string) => fromCode(parseInt(hex, 16)))
    .replace(/&#([0-9]{1,10});?/g, (_all, digits: string) => fromCode(parseInt(digits, 10)))
    .replace(/\\u\{([0-9a-f]{1,8})\}/gi, (_all, hex: string) => fromCode(parseInt(hex, 16)))
    .replace(/\\u([0-9a-f]{4})/gi, (_all, hex: string) => fromCode(parseInt(hex, 16)))
    .replace(/\\x([0-9a-f]{2})/gi, (_all, hex: string) => fromCode(parseInt(hex, 16)))
    // CSS: a backslash and up to six hex digits (and one space after), or a backslash before any other character.
    .replace(/\\([0-9a-f]{1,6}) ?/gi, (_all, hex: string) => fromCode(parseInt(hex, 16)))
    .replace(/\\([^\n0-9a-f])/gi, "$1");
}

/** The first refused word in a file's text (lower case), if any; `page` for HTML, where srcdoc is refused too. */
export function refusedWordIn(text: string, page: boolean): string | undefined {
  return (page ? PAGE_WORDS : SCRIPT_WORDS).exec(plain(text))?.[0].toLowerCase();
}
