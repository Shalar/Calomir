/**
 * Purpose: Unit tests for the document formats (#30): the safe XML reader, RSS and Atom items, Prometheus metrics,
 *          and the manifest's rules for `feed`, `xml` and `metrics` actions.
 * Dependencies: vitest, ../../src/widgets/host/xml-document, ../../src/widgets/host/feed-items,
 *               ../../src/widgets/host/prometheus-metrics, ../../src/widgets/host/widget-manifest, ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { feedItems, MAX_FEED_ITEMS } from "../../src/widgets/host/feed-items.js";
import { MAX_METRIC_SAMPLES, prometheusSamples } from "../../src/widgets/host/prometheus-metrics.js";
import { widgetManifestSchema } from "../../src/widgets/host/widget-manifest.js";
import { xmlName, xmlToJson } from "../../src/widgets/host/xml-document.js";
import { calendarManifest } from "../support/widget-packages.js";

describe("the XML reader", () => {
  it("gives names that fit field paths, and keeps every value a string", () => {
    expect(xmlName("dc:creator")).toBe("creator");
    expect(xmlName("last-updated")).toBe("lastUpdated");
    expect(xmlName("media_content")).toBe("mediaContent");
    expect(xmlName("2x")).toBe("x2x");
    expect(xmlToJson("<?xml version=\"1.0\"?><Root count=\"2\"><dc:creator>me</dc:creator><last-updated>5</last-updated></Root>"))
      .toEqual({ Root: { count: "2", creator: "me", lastUpdated: "5" } });
  });

  it("keeps an element's text under text when it has attributes, and lets an element win over an attribute", () => {
    expect(xmlToJson("<a title=\"attr\"><b lang=\"en\">hi &amp; bye &#169;</b><title>element</title></a>"))
      .toEqual({ a: { b: { lang: "en", text: "hi & bye ©" }, title: "element" } });
  });

  it("makes repeated elements lists, and listed paths lists even with one element", () => {
    expect(xmlToJson("<c><v id=\"1\"/><v id=\"2\"/></c>")).toEqual({ c: { v: [{ id: "1" }, { id: "2" }] } });
    expect(xmlToJson("<c><v id=\"1\"/></c>")).toEqual({ c: { v: { id: "1" } } });
    expect(xmlToJson("<c><v id=\"1\"/></c>", ["c.v"])).toEqual({ c: { v: [{ id: "1" }] } });
  });

  it("refuses DOCTYPEs and entity declarations, so nothing external is read and nothing expands", () => {
    expect(() => xmlToJson("<!DOCTYPE x [<!ENTITY e SYSTEM \"file:///etc/passwd\">]><x>&e;</x>")).toThrow("DOCTYPE");
    expect(() => xmlToJson("<!doctype x><x/>")).toThrow("DOCTYPE");
    expect(() => xmlToJson("<x><!ENTITY a \"b\"></x>")).toThrow();
  });

  it("refuses deep nesting and documents without a root element", () => {
    expect(() => xmlToJson(`${"<a>".repeat(500)}${"</a>".repeat(500)}`)).toThrow();
    expect(() => xmlToJson("just text")).toThrow();
  });
});

describe("RSS and Atom items", () => {
  it("reads RSS 2.0, with HTML summaries as plain text and dc:creator as the author", () => {
    const items = feedItems(`<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>News</title>
      <item><title>First &amp; best</title><link>https://example.com/1</link><guid isPermaLink="false">id-1</guid>
        <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate><description><![CDATA[<p>Hello <b>world</b>&nbsp;&amp; more</p><script>alert(1)</script>]]></description><dc:creator>Ann</dc:creator></item>
      <item><title>Second</title><link>https://example.com/2</link><pubDate>not a date</pubDate></item></channel></rss>`);
    expect(items).toEqual([
      { id: "id-1", title: "First & best", link: "https://example.com/1", date: "2026-12-01T10:00:00.000Z", summary: "Hello world & more", author: "Ann" },
      { id: "https://example.com/2", title: "Second", link: "https://example.com/2", date: "", summary: "", author: "" },
    ]);
  });

  it("reads Atom, taking the alternate link and the author's name", () => {
    const items = feedItems(`<feed xmlns="http://www.w3.org/2005/Atom"><title>Releases</title><entry><id>tag:x,2026:1</id><title type="html">v1.0</title>
      <link rel="self" href="https://example.com/self"/><link rel="alternate" href="https://example.com/v1"/><updated>2026-12-02T08:00:00Z</updated>
      <summary type="html">&lt;p&gt;Notes&lt;/p&gt;</summary><author><name>Bo</name></author></entry></feed>`);
    expect(items).toEqual([{ id: "tag:x,2026:1", title: "v1.0", link: "https://example.com/v1", date: "2026-12-02T08:00:00.000Z", summary: "Notes", author: "Bo" }]);
  });

  it("reads RSS 1.0 (RDF), and caps the items", () => {
    const rdf = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/"><item><title>A</title><link>https://a</link></item></rdf:RDF>`;
    expect(feedItems(rdf).map((item) => item.title)).toEqual(["A"]);
    const many = `<rss><channel>${"<item><title>x</title></item>".repeat(MAX_FEED_ITEMS + 10)}</channel></rss>`;
    expect(feedItems(many)).toHaveLength(MAX_FEED_ITEMS);
  });

  it("refuses anything that isn't a feed", () => {
    expect(() => feedItems("<html><body>hi</body></html>")).toThrow("Not an RSS or Atom feed");
  });
});

describe("Prometheus metrics", () => {
  const page = `# HELP node_load1 1m load average.
# TYPE node_load1 gauge
node_load1 0.42
node_filesystem_avail_bytes{device="/dev/sda1",mountpoint="/"} 1.5e+10 1700000000000
node_filesystem_avail_bytes{device="/dev/sdb1",mountpoint="/mnt/a \\"b\\""} 2048
node_filesystem_size_bytes{mountpoint="/"} +Inf
node_network_receive_bytes_total{device="eth0"} 12345
broken{mountpoint="/" 3
node_cpu_seconds_total{cpu="0",mode="idle"} NaN
`;

  it("keeps the named metrics and prefixes, with their labels and values", () => {
    expect(prometheusSamples(page, ["node_load1", "node_filesystem_*", "node_cpu_seconds_total"])).toEqual([
      { name: "node_load1", labels: {}, value: 0.42 },
      { name: "node_filesystem_avail_bytes", labels: { device: "/dev/sda1", mountpoint: "/" }, value: 1.5e10 },
      { name: "node_filesystem_avail_bytes", labels: { device: "/dev/sdb1", mountpoint: "/mnt/a \"b\"" }, value: 2048 },
      { name: "node_filesystem_size_bytes", labels: { mountpoint: "/" }, value: "+Inf" },
      { name: "node_cpu_seconds_total", labels: { cpu: "0", mode: "idle" }, value: "NaN" },
    ]);
  });

  it("skips what isn't named and lines that don't parse, and caps the samples", () => {
    expect(prometheusSamples(page, ["broken", "missing"])).toEqual([]);
    expect(prometheusSamples(Array.from({ length: MAX_METRIC_SAMPLES + 5 }, (_, index) => `m{i="${String(index)}"} 1`).join("\n"), ["m"])).toHaveLength(MAX_METRIC_SAMPLES);
  });
});

describe("the manifest's document formats", () => {
  const issues = (actions: Record<string, unknown>[], services?: Record<string, unknown>): string => {
    const parsed = widgetManifestSchema.safeParse({ ...calendarManifest(), settings: [], ui: { entry: "index.html" }, actions,
      services: services ?? { web: { label: "Web", url: "base", testPath: "/", secret: { type: "template" } }, feed: { label: "Private feed", secret: { type: "template" } } } });
    return parsed.success ? "" : parsed.error.issues.map((issue) => issue.message).join(" | ");
  };
  const read = (format: string, extra: Record<string, unknown> = {}, service = "web"): Record<string, unknown> => ({ name: "a", service, method: "GET", path: "/x", fields: [], format, ...extra });

  it("accepts feeds (private ones too), XML with lists, and metrics that name what they keep", () => {
    expect(issues([read("feed", { fields: ["title", "link"] }), { ...read("feed", {}, "feed"), name: "b", path: "" }, { ...read("xml", { lists: ["Root.Item"], fields: ["Root.Item.name"] }), name: "c" },
      { ...read("metrics", { metrics: ["node_load1", "node_filesystem_*"] }), name: "d" }])).toBe("");
  });

  it("refuses feeds and metrics that aren't GET reads, and lists or metrics on the wrong format", () => {
    expect(issues([read("feed", { method: "POST" })])).toContain("must be a GET read");
    expect(issues([read("metrics", { metrics: ["x"], access: "write", method: "POST" })])).toContain("must be a GET read");
    expect(issues([read("json", { lists: ["a"] })])).toContain("only XML answers need");
    expect(issues([read("metrics")])).toContain("must name the ones it keeps");
    expect(issues([read("json", { metrics: ["x"] })])).toContain("doesn't read them");
    expect(issues([read("metrics", { metrics: ["bad-name"] })])).toContain("Metric names look like");
    expect(issues([{ ...read("xml", {}, "feed"), path: "/x" }])).toContain("reads its full address as it is");
  });
});
