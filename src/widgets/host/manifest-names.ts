/**
 * Purpose: How a widget manifest may spell the names it uses for a service's own things: response field paths, query
 *          and form parameter names, header names and fixed paths.
 * Responsibilities: One definition of each, shared by the manifest, data filters, people views and service kinds, so
 *                   a service's own spelling (keys with spaces such as Moonraker's "temperature_sensor chamber",
 *                   "@odata.count", "filter[status]", "/v1/items:batchGet") never needs a change to Calomir.
 * Public APIs: fieldPath, keptFieldPath, fieldSegments, paramName, headerName, isReservedHeader, fixedPath, fixedPathIssue
 * Dependencies: zod
 * Notes: Only security limits are kept. Field paths are walked with own-property checks and copied with
 *        defineProperty (field-projection.ts, data-filters.ts, people-views.ts), so any key is only a name. Parameter
 *        names are the author's and always sent encoded. Header names are HTTP tokens; "_" counts as "-" when checking
 *        reserved ones, since some servers (CGI, WSGI) treat them alike. A fixed path never has a "." or ".." segment,
 *        plain or encoded, so it can't climb above the service's address.
 */
import { z } from "zod";

/** Whether `text` holds control characters (C0, DEL, C1) or Unicode line and paragraph separators. */
function hasControl(text: string): boolean {
  return Array.from(text).some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;
  });
}

/**
 * One key in a field path: any text without control characters, where "." and "\" are written "\." and "\\"
 * ("app\.kubernetes\.io/name").
 */
const SEGMENT = "(?:[^.\\\\\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]|\\\\[.\\\\])+";
const FIELD_PATH = new RegExp(`^${SEGMENT}(\\.${SEGMENT})*$`, "u");

/** The keys of a field path, unescaped: "labels.app\.kubernetes\.io/name" → ["labels", "app.kubernetes.io/name"]. */
export function fieldSegments(path: string): string[] {
  const segments: string[] = [];
  let current = "";
  for (let index = 0; index < path.length; index += 1) {
    const character = path[index] ?? "";
    if (character === "\\") {
      index += 1;
      current += path[index] ?? "";
    } else if (character === ".") {
      segments.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  segments.push(current);
  return segments;
}

/**
 * A path to a value in an answer: keys joined by "." ("series.title", "@odata.count",
 * "result.status.temperature_sensor chamber.temperature"), with "\." for a dot inside a key. A lone "*" isn't a key
 * here.
 */
export const fieldPath = z.string().max(300)
  .regex(FIELD_PATH, "Field paths are keys joined by \".\", like series.title, with \\. for a dot inside a key.")
  .refine((path) => !path.split(".").includes("*"), "\"*\" only stands for every key in an action's kept fields.");

/** A kept field: like a field path, where a lone "*" key stands for every key of an object (result.torrents.*.name). */
export const keptFieldPath = z.string().max(300)
  .regex(FIELD_PATH, "Field paths are keys joined by \".\", like series.title, with \\. for a dot inside a key and * for every key of a map.");

/** A query parameter's, form field's or JSON body field's name as the service spells it: any printable text. */
export const paramName = z.string().min(1).max(200)
  .refine((name) => !hasControl(name), "Parameter names can't hold control characters.")
  .refine((name) => name !== "__proto__", "\"__proto__\" can't be a parameter name.");

/** An HTTP header name (a token, RFC 9110). */
export const headerName = z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/, "Header names are letters, digits and !#$%&'*+.^_`|~-.");

/** Headers an action may never set: credentials, and anything about where or how the request goes. */
const RESERVED_HEADER = /^(authorization|proxy-.*|cookie|set-cookie|host|content-type|content-length|content-encoding|accept|accept-encoding|connection|keep-alive|transfer-encoding|te|trailer|upgrade|expect|forwarded|origin|referer|x-forwarded-.*|x-real-ip|x-client-ip|x-original-.*|x-rewrite-url|x-http-method(-override)?|x-method-override|x-api-key)$/;

/** Whether `name` is (or, with "_" read as "-", could be taken for) a header Calomir keeps for itself. */
export function isReservedHeader(name: string): boolean {
  return RESERVED_HEADER.test(name.toLowerCase().replaceAll("_", "-"));
}

/** The characters a fixed path may hold (RFC 3986 pchar and "/"), with "{name}" placeholders and %XX escapes. */
const FIXED_PATH = /^(\/(?:[A-Za-z0-9\-._~!$&'()*+,;=:@/]|%[0-9A-Fa-f]{2}|\{[a-zA-Z][a-zA-Z0-9]{0,39}\})*)?$/;

/** Why a fixed path (an action's, a test's or a sign-in's) can't be used, or undefined when it can. */
export function fixedPathIssue(path: string): string | undefined {
  if (!FIXED_PATH.test(path)) {
    return "Paths are fixed: \"/\" then letters, digits, -._~!$&'()*+,;=:@ and %XX escapes, with {name} where a value goes; no query.";
  }
  for (const segment of path.split("/").slice(1)) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return "A path has a broken %XX escape.";
    }
    if (decoded === "." || decoded === ".." || /[/\\]/.test(decoded) || hasControl(decoded)) {
      return "A path can't have \".\" or \"..\" segments, or escape \"/\", \"\\\" or control characters.";
    }
  }
  return undefined;
}

/** A fixed path, checked as fixedPathIssue says. */
export const fixedPath = z.string().max(1000).superRefine((path, context) => {
  const issue = fixedPathIssue(path);
  if (issue !== undefined) {
    context.addIssue({ code: "custom", message: issue });
  }
});
