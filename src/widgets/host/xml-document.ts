/**
 * Purpose: Reads an XML answer safely and turns it into plain JSON, for the `feed` and `xml` action formats.
 * Responsibilities: Refuse documents with a DOCTYPE or entity declarations (so no external entities, DTDs or entity
 *                   expansion), parse it (leniently, as real feeds need), and give each element and attribute
 *                   a field-path-friendly name: namespace prefix dropped, other characters folded into camelCase.
 *                   Values stay strings; an element with attributes or children keeps its text under `text`; when an
 *                   attribute and a child element share a name, the element wins. Paths listed in `lists` are always
 *                   lists, since XML can't say whether one element is a list of one.
 * Public APIs: xmlToJson, xmlName, XML_TEXT
 * Dependencies: fast-xml-parser (MIT)
 * Notes: No widget code runs here. Depth is capped so a hostile document can't exhaust the stack; the answer's size
 *        is already capped by ServiceHttp.
 */
import { XMLParser } from "fast-xml-parser";

/** The key an element's own text goes under when it also has attributes or children. */
export const XML_TEXT = "text";
const MAX_DEPTH = 64;
const ATTRIBUTE = "@_";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: ATTRIBUTE,
  textNodeName: "#text",
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
  htmlEntities: false,
  ignoreDeclaration: true,
  ignorePiTags: true,
  trimValues: true,
});

/** An XML name as a field-path segment: "dc:creator" → "creator", "last-updated" → "lastUpdated", "2x" → "x2x". */
export function xmlName(name: string): string {
  const local = name.includes(":") ? name.slice(name.lastIndexOf(":") + 1) : name;
  const parts = local.split(/[^A-Za-z0-9]+/).filter((part) => part !== "");
  const joined = parts.map((part, index) => (index === 0 ? part : `${part.charAt(0).toUpperCase()}${part.slice(1)}`)).join("");
  if (joined === "") {
    return "x";
  }
  return /^[A-Za-z]/.test(joined) ? joined : `x${joined}`;
}

/** Numeric character references (&#169; &#x2014;), which the parser leaves as they are. */
function decodeNumeric(text: string): string {
  return text.replace(/&#(x[0-9A-Fa-f]{1,6}|[0-9]{1,7});/g, (whole, code: string) => {
    const point = code.startsWith("x") ? Number.parseInt(code.slice(1), 16) : Number.parseInt(code, 10);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  });
}

function scalar(value: unknown): string {
  return typeof value === "string" ? decodeNumeric(value) : typeof value === "number" || typeof value === "boolean" ? String(value) : "";
}

function convert(value: unknown, path: string, lists: ReadonlySet<string>, depth: number): unknown {
  if (depth > MAX_DEPTH) {
    throw new Error("The document is nested too deeply.");
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => convert(item, path, lists, depth + 1));
  }
  if (typeof value !== "object" || value === null) {
    return scalar(value);
  }
  const result: Record<string, unknown> = {};
  const entries = Object.entries(value as Record<string, unknown>);
  // Elements first, so an attribute of the same name never replaces one.
  for (const [key, child] of entries.filter(([name]) => !name.startsWith(ATTRIBUTE) && name !== "#text")) {
    const name = xmlName(key);
    const childPath = path === "" ? name : `${path}.${name}`;
    const converted = convert(child, childPath, lists, depth + 1);
    const listed: unknown = lists.has(childPath) && !Array.isArray(converted) ? [converted] : converted;
    const existing = result[name];
    // Two names that fold to the same one ("a-b" and "aB") become one list.
    result[name] = existing === undefined ? listed : [...asList(existing), ...asList(listed)];
  }
  for (const [key, child] of entries.filter(([name]) => name.startsWith(ATTRIBUTE))) {
    const name = xmlName(key.slice(ATTRIBUTE.length));
    if (!(name in result)) {
      result[name] = scalar(child);
    }
  }
  const text: unknown = (value as Record<string, unknown>)["#text"];
  if (text !== undefined && !(XML_TEXT in result)) {
    result[XML_TEXT] = scalar(text);
  }
  return result;
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : [value];
}

/**
 * The document as JSON, or an Error saying why it can't be read. `lists` names the dot paths (with converted names,
 * from the root element down, e.g. "rss.channel.item") that are always lists.
 */
export function xmlToJson(text: string, lists: readonly string[] = []): Record<string, unknown> {
  if (/<!DOCTYPE/i.test(text) || /<!ENTITY/i.test(text)) {
    throw new Error("Documents with a DOCTYPE aren't read.");
  }
  const parsed: unknown = parser.parse(text);
  const converted = convert(parsed, "", new Set(lists), 0);
  if (typeof converted !== "object" || converted === null || Array.isArray(converted) || Object.keys(converted).length === 0) {
    throw new Error("The document has no root element.");
  }
  return converted as Record<string, unknown>;
}
