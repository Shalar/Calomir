/**
 * Purpose: What an action may send besides JSON and forms: a fixed XML document (XML-RPC for rTorrent, SOAP, WebDAV
 *          and CalDAV queries) with the widget's inputs filled in, and fixed request headers (SOAPAction, Depth).
 * Responsibilities: The schemas for an action's `xml` and `headers`, their manifest checks, and building the XML
 *                   text: each "{name}" is replaced by that input's checked value, XML-escaped.
 * Public APIs: xmlBodySchema, XmlBody, fixedHeadersSchema, XML_PLACEHOLDER, xmlPlaceholders, buildXmlBody,
 *              xmlRequestIssues, escapeXml
 * Dependencies: zod
 * Notes: The template is the manifest's, so a widget only ever supplies values, never markup: "<" in an input is
 *        sent as "&lt;". A template with a DOCTYPE or entity declarations is refused, like XML answers are. Fixed
 *        headers can't carry credentials or change where or how the request goes: those headers are Calomir's.
 */
import { z } from "zod";

/** "{name}" anywhere in an XML template: an input's value, escaped. */
export const XML_PLACEHOLDER = /\{([a-zA-Z][a-zA-Z0-9]{0,39})\}/g;

export const xmlBodySchema = z.object({
  /** The document sent, with "{name}" where each input goes. */
  template: z.string().min(1).max(8000)
    .refine((text) => !/<!DOCTYPE|<!ENTITY/i.test(text), "An XML body can't declare a DOCTYPE or entities."),
  contentType: z.enum(["text/xml", "application/xml", "application/soap+xml"]).default("text/xml"),
}).strict();

export type XmlBody = z.infer<typeof xmlBodySchema>;

/** Headers an action may never set: credentials, and anything about where or how the request goes. */
const RESERVED_HEADER = /^(authorization|proxy-.*|cookie|set-cookie|host|content-type|content-length|content-encoding|accept|accept-encoding|connection|keep-alive|transfer-encoding|te|trailer|upgrade|expect|forwarded|origin|referer|x-forwarded-.*|x-real-ip|x-api-key)$/i;

export const fixedHeadersSchema = z.record(
  z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/, "Header names are letters, digits and -."),
  z.string().max(200).regex(/^[\x20-\x7E]*$/, "Use printable characters only."),
).refine((headers) => Object.keys(headers).length <= 10, "At most 10 fixed headers.");

/** The input names an XML template uses, each once. */
export function xmlPlaceholders(template: string): string[] {
  return [...new Set([...template.matchAll(XML_PLACEHOLDER)].map((match) => match[1] ?? ""))];
}

export function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** The XML text with each input's (already checked) value in place of its "{name}". */
export function buildXmlBody(xml: XmlBody, inputs: ReadonlyMap<string, unknown>, joinOf: (name: string) => string): string {
  return xml.template.replace(XML_PLACEHOLDER, (whole, name: string) => {
    if (!inputs.has(name)) {
      return whole;
    }
    const value = inputs.get(name);
    return escapeXml(Array.isArray(value) ? value.map(String).join(joinOf(name)) : String(value));
  });
}

/** What the manifest checks need to know about an action. */
interface XmlAction {
  readonly name: string;
  readonly service: string;
  readonly body?: unknown;
  readonly bodyFormat: string;
  readonly inputs: Readonly<Record<string, unknown>>;
  readonly xml?: XmlBody | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

/** The manifest's problems with XML bodies and fixed headers, as sentences. */
export function xmlRequestIssues(action: XmlAction, credentialHeaders: readonly string[]): string[] {
  const issues: string[] = [];
  if (action.xml !== undefined) {
    if (action.body !== undefined) {
      issues.push(`Action "${action.name}" sends an XML body, so it can't also have body fields.`);
    }
    const used = xmlPlaceholders(action.xml.template);
    for (const name of used.filter((one) => !(one in action.inputs))) {
      issues.push(`Action "${action.name}" uses "{${name}}" in its XML body, which isn't one of its inputs.`);
    }
    for (const name of Object.keys(action.inputs).filter((one) => !used.includes(one))) {
      issues.push(`Action "${action.name}" declares input "${name}", which its XML body doesn't use.`);
    }
  }
  for (const name of Object.keys(action.headers ?? {}).filter((one) => RESERVED_HEADER.test(one))) {
    issues.push(`Action "${action.name}" sets header "${name}": credentials and the request's own headers (Host, Content-Type, Accept…) can't be set by an action.`);
  }
  const taken = new Set(credentialHeaders.map((name) => name.toLowerCase()));
  for (const name of Object.keys(action.headers ?? {}).filter((one) => taken.has(one.toLowerCase()))) {
    issues.push(`Action "${action.name}" sets header "${name}", which carries its service's credential.`);
  }
  return issues;
}
