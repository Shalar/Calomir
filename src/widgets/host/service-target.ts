/**
 * Purpose: Where a request to a service goes, and what it carries, for each kind of secret.
 * Responsibilities: serviceTarget: from the service kind, the entry's address, the credential and the action's path,
 *                   the base address, path, headers and query to send. A key or login goes to the entry's address
 *                   (service-credentials places it); a template is its own address, with its {n} tags filled (used
 *                   as it is, or as the base the action's path is added to). checkTemplateAddress checks a templated
 *                   address before it's saved; fillTemplateAddress fills it, keeping its origin.
 * Public APIs: serviceTarget, ServiceTarget, fillTemplateAddress, checkTemplateAddress, fixedOriginOf
 * Dependencies: ../../errors/app-errors, ./service-credentials, ./service-kinds
 * Notes: Pure functions. Template values are percent-encoded for where they land: a value in the path stays inside
 *        its segment ("/", "?", "#" encoded; "." and ".." refused), one in the query can't add a parameter. The part
 *        of a templated address before its first tag must be a whole origin and "/" or "?", so a value can never change
 *        which server is called. Error messages name the service, never the address or a value.
 */
import { ForbiddenError, InvalidInputError } from "../../errors/app-errors.js";
import { credentialPlacement, type Credential } from "./service-credentials.js";
import { TEMPLATE_TAG, templateTags, urlTypeOf, type ServiceKind } from "./service-kinds.js";

export interface ServiceTarget {
  /** The address the path is added to (it may carry its own query: a private feed's token, a filled template). */
  readonly baseUrl: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string>>;
}

/** One value for a path segment: encoded so it stays inside the segment; refused if it would be "." or "..". */
function pathValue(value: string, service: string): string {
  const encoded = encodeURIComponent(value);
  return encoded === "." || encoded === ".." ? refuse(service) : encoded;
}

function refuse(service: string): never {
  throw new ForbiddenError(`${service}'s secret has a value that can't go in its address.`);
}

/** A path with its {n} tags filled; no segment may end up "." or "..". */
function fillTemplatePath(path: string, values: readonly string[], service: string): string {
  const filled = path.replace(TEMPLATE_TAG, (_match, tag: string) => pathValue(values[Number(tag) - 1] ?? refuse(service), service));
  return filled.split("/").some((segment) => segment === "." || segment === "..") ? refuse(service) : filled;
}

/** The origin a templated address is fixed to: the part before its first tag must be "scheme://host[:port]/" or "…?". */
export function fixedOriginOf(template: string): string | undefined {
  const at = template.search(/\{[1-9]\}/);
  const prefix = at < 0 ? template : template.slice(0, at);
  try {
    const url = new URL(prefix);
    const origin = url.origin;
    const fixed = (url.protocol === "http:" || url.protocol === "https:") && url.username === "" && url.password === ""
      && (prefix.startsWith(`${origin}/`) || prefix.startsWith(`${origin}?`) || (at < 0 && prefix === origin));
    return fixed ? origin : undefined;
  } catch {
    return undefined;
  }
}

/** The address with its scheme, host and port written as the URL standard does (lowercase, no default port). */
function normalizedOrigin(address: string): string {
  const start = address.indexOf("://");
  if (start < 0) {
    return address;
  }
  const end = address.slice(start + 3).search(/[/?#{]/);
  const authority = end < 0 ? address.length : start + 3 + end;
  try {
    return `${new URL(address.slice(0, authority)).origin}${address.slice(authority)}`;
  } catch {
    return address;
  }
}

/** Checks a template's address before it's saved: http(s), a fixed origin, no #, and tags 1..fields only, each used. */
export function checkTemplateAddress(template: string, fields: number, path = "credential.address"): string {
  const trimmed = normalizedOrigin(template.trim());
  const origin = fixedOriginOf(trimmed);
  const tags = templateTags(trimmed);
  const problem = origin === undefined ? "Start the address with http:// or https://, the server and a /, before any {1} tag."
    : trimmed.includes("#") ? "Leave out # in the address."
      : tags.some((tag) => tag > fields) ? `This service's template has ${String(fields)} field${fields === 1 ? "" : "s"}: use tags {1} up to {${String(fields)}}.`
        : Array.from({ length: fields }, (_unused, index) => index + 1).some((tag) => !tags.includes(tag)) ? "Put every field's tag ({1}, {2}…) in the address."
          : undefined;
  if (problem !== undefined) {
    throw new InvalidInputError(problem, [], [{ path, code: "invalid_url" }]);
  }
  return trimmed;
}

/** A templated address with its tags filled: path values per segment, query values encoded; it must keep its origin. */
export function fillTemplateAddress(template: string, values: readonly string[], service: string): string {
  const at = template.indexOf("?");
  const path = at < 0 ? template : template.slice(0, at);
  const query = at < 0 ? undefined : template.slice(at + 1);
  const origin = fixedOriginOf(template) ?? refuse(service);
  const scheme = path.slice(0, origin.length);
  const filled = `${scheme}${fillTemplatePath(path.slice(origin.length), values, service)}${query === undefined ? "" : `?${query.replace(TEMPLATE_TAG, (_match, tag: string) => encodeURIComponent(values[Number(tag) - 1] ?? refuse(service)))}`}`;
  try {
    return new URL(filled).origin === origin ? filled : refuse(service);
  } catch {
    return refuse(service);
  }
}

/** Where a request for `path` goes and what it carries, given the kind's secret and the entry's credential. */
export function serviceTarget(kind: ServiceKind, entryUrl: string, credential: Credential, path: string, service: string): ServiceTarget {
  const placement = credentialPlacement(kind.secret, credential, service);
  if (credential.type !== "template") {
    return { baseUrl: entryUrl, path, headers: placement.headers, query: placement.query };
  }
  // The template is the address: filled, it must still be on the entry's origin (which the secret allows).
  const filled = fillTemplateAddress(credential.address, credential.values, service);
  if (new URL(filled).origin !== new URL(entryUrl).origin) {
    refuse(service);
  }
  return { baseUrl: filled, path: urlTypeOf(kind) === "full" ? "" : path, headers: {}, query: {} };
}
