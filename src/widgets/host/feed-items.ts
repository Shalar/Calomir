/**
 * Purpose: Turns an RSS or Atom feed into a plain list of items, on the server, for the `feed` action format.
 * Responsibilities: Read RSS 2.0 (rss.channel.item), RSS 1.0 (RDF.item) and Atom (feed.entry) through the safe XML
 *                   reader, and give each item an id, title, link, date (ISO, or "" when missing or unreadable), plain
 *                   text summary and author. Caps the items and the summary's length.
 * Public APIs: feedItems, FeedItem, MAX_FEED_ITEMS
 * Dependencies: ./xml-document
 * Notes: Summaries are made plain text (tags dropped, common HTML entities decoded); the widget decides how to show
 *        them. Links are passed on as they are: opening one still goes through host.openLink's checks.
 */
import { XML_TEXT, xmlToJson } from "./xml-document.js";

export const MAX_FEED_ITEMS = 500;
const MAX_SUMMARY = 1000;
const MAX_TEXT = 500;

export interface FeedItem {
  readonly id: string;
  readonly title: string;
  readonly link: string;
  readonly date: string;
  readonly summary: string;
  readonly author: string;
}

type Node = Record<string, unknown>;

const HTML_ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

function listOf(value: unknown): unknown[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

/** An element's text: a string, or an object's `text` (when it has attributes). */
function textOf(value: unknown): string {
  const first: unknown = Array.isArray(value) ? (value as unknown[])[0] : value;
  if (typeof first === "string") {
    return first.trim();
  }
  if (typeof first === "object" && first !== null) {
    const text = (first as Node)[XML_TEXT];
    return typeof text === "string" ? text.trim() : "";
  }
  return "";
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** HTML (as feeds put in descriptions) as plain text. */
function plainText(html: string): string {
  const stripped = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x[0-9A-Fa-f]{1,6}|#[0-9]{1,7}|[a-z]+);/g, (whole, code: string) => {
      if (code.startsWith("#")) {
        const point = code.startsWith("#x") ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
        return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
      }
      return HTML_ENTITIES[code] ?? whole;
    });
  return stripped.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter((line) => line !== "").join("\n");
}

function isoDate(text: string): string {
  if (text === "") {
    return "";
  }
  const time = Date.parse(text);
  return Number.isNaN(time) ? "" : new Date(time).toISOString();
}

/** Atom's link: the rel="alternate" (or rel-less) one's href. */
function atomLink(value: unknown): string {
  const links = listOf(value).filter((link): link is Node => typeof link === "object" && link !== null);
  const chosen = links.find((link) => link["rel"] === undefined || link["rel"] === "alternate") ?? links[0];
  const href = chosen?.["href"];
  return typeof href === "string" ? href.trim() : textOf(value);
}

/** An author as text: Atom's name, RSS's author or dc:creator. */
function authorOf(item: Node): string {
  const author = nodeOf(item["author"]);
  if (author !== undefined && "name" in author) {
    return textOf(author["name"]);
  }
  return textOf(item["author"]) || textOf(item["creator"]);
}

function itemOf(item: Node, atom: boolean): FeedItem {
  const link = atom ? atomLink(item["link"]) : textOf(item["link"]) || atomLink(item["link"]);
  const summary = textOf(item["description"]) || textOf(item["summary"]) || textOf(item["content"]) || textOf(item["encoded"]);
  return {
    id: clip(textOf(item["guid"]) || textOf(item["id"]) || link || textOf(item["title"]), MAX_TEXT),
    title: clip(plainText(textOf(item["title"])), MAX_TEXT),
    link: clip(link, 2000),
    date: isoDate(textOf(item["pubDate"]) || textOf(item["updated"]) || textOf(item["published"]) || textOf(item["date"])),
    summary: clip(plainText(summary), MAX_SUMMARY),
    author: clip(plainText(authorOf(item)), MAX_TEXT),
  };
}

/** The feed's items, newest first as the feed gives them, at most MAX_FEED_ITEMS. Throws for anything else. */
export function feedItems(text: string): FeedItem[] {
  const document = xmlToJson(text);
  const channel = nodeOf(nodeOf(document["rss"])?.["channel"]);
  const rdf = nodeOf(document["RDF"]);
  const atom = nodeOf(document["feed"]);
  let items: unknown[];
  if (channel !== undefined) {
    items = listOf(channel["item"]);
  } else if (rdf !== undefined) {
    items = listOf(rdf["item"]);
  } else if (atom !== undefined) {
    items = listOf(atom["entry"]);
  } else {
    throw new Error("Not an RSS or Atom feed.");
  }
  return items.slice(0, MAX_FEED_ITEMS).flatMap((item) => {
    const node = nodeOf(item);
    return node === undefined ? [] : [itemOf(node, atom !== undefined && channel === undefined && rdf === undefined)];
  });
}

/** The first object in `value` (an element that may have been repeated), if any. */
function nodeOf(value: unknown): Node | undefined {
  const first: unknown = Array.isArray(value) ? (value as unknown[])[0] : value;
  return typeof first === "object" && first !== null && !Array.isArray(first) ? (first as Node) : undefined;
}
