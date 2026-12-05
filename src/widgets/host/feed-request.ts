/**
 * Purpose: Helpers for widget services that read documents rather than JSON: iCalendar, RSS and Atom feeds, XML
 *          answers and Prometheus metrics pages.
 * Responsibilities: Check a secret that *is* a feed address (http or https, at the service entry's origin, which the
 *                   secret allows); parse a fetched document into what the action's format gives, with a plain error
 *                   naming the service otherwise.
 * Public APIs: secretFeedUrl, feedEvents, feedEntries, xmlAnswer, metricSamples, FEED_ACCEPT, XML_ACCEPT, METRICS_ACCEPT
 * Dependencies: ../../errors/app-errors, ./ics-events, ./feed-items, ./xml-document, ./prometheus-metrics
 * Notes: The address never reaches the browser or the log: error messages name the service only.
 */
import { ForbiddenError, ServiceCallError } from "../../errors/app-errors.js";
import { feedItems, type FeedItem } from "./feed-items.js";
import { icsEvents, type IcsEvent } from "./ics-events.js";
import { prometheusSamples, type MetricSample } from "./prometheus-metrics.js";
import { xmlToJson } from "./xml-document.js";

export const FEED_ACCEPT = "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5";
export const XML_ACCEPT = "application/xml, text/xml;q=0.9, */*;q=0.5";
export const METRICS_ACCEPT = "text/plain;version=0.0.4, text/plain;q=0.9, */*;q=0.5";

const DAY_MS = 86_400_000;

/** The feed address held in a secret, if it's a web address at the entry's origin; refuses anything else. */
export function secretFeedUrl(secret: string, entryUrl: string, service: string): string {
  let feed: URL;
  try {
    feed = new URL(secret.trim());
  } catch {
    throw new ForbiddenError(`${service}'s secret isn't a web address. For a private feed, the secret's value is the feed's full address.`);
  }
  if ((feed.protocol !== "http:" && feed.protocol !== "https:") || feed.origin !== new URL(entryUrl).origin) {
    throw new ForbiddenError(`${service}'s secret points somewhere other than the service's address.`);
  }
  return feed.toString();
}

/** Events in [start, end) from the query (ISO date-times), else the next 31 days. */
export function feedEvents(text: string, service: string, query: URLSearchParams): IcsEvent[] {
  const now = Date.now();
  const from = new Date(query.get("start") ?? now);
  const to = new Date(query.get("end") ?? now + 31 * DAY_MS);
  try {
    return icsEvents(text, Number.isNaN(from.getTime()) ? new Date(now) : from, Number.isNaN(to.getTime()) ? new Date(now + 31 * DAY_MS) : to);
  } catch {
    throw new ServiceCallError(`${service} didn't answer with an iCalendar feed.`);
  }
}

/** An RSS or Atom feed's items. */
export function feedEntries(text: string, service: string): FeedItem[] {
  try {
    return feedItems(text);
  } catch {
    throw new ServiceCallError(`${service} didn't answer with an RSS or Atom feed.`);
  }
}

/** An XML answer as JSON; `lists` are the paths that are always lists. */
export function xmlAnswer(text: string, lists: readonly string[], service: string): Record<string, unknown> {
  try {
    return xmlToJson(text, lists);
  } catch {
    throw new ServiceCallError(`${service} didn't answer with XML that Calomir reads (documents with a DOCTYPE aren't read).`);
  }
}

/** The named metrics' samples from a Prometheus text page. */
export function metricSamples(text: string, keep: readonly string[], service: string): MetricSample[] {
  if (/^\s*[{[<]/.test(text)) {
    throw new ServiceCallError(`${service} didn't answer with Prometheus metrics.`);
  }
  return prometheusSamples(text, keep);
}
