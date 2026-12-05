/**
 * Purpose: Reads Prometheus's text exposition format (a /metrics page) into plain samples, for the `metrics` format.
 * Responsibilities: Parse each sample line (name, labels, value; a timestamp is ignored), keep only the metrics the
 *                   manifest names (exact names, or prefixes ending in "*"), and cap how many samples are kept.
 * Public APIs: prometheusSamples, MetricSample, MAX_METRIC_SAMPLES
 * Dependencies: none
 * Notes: Comments (# HELP, # TYPE) are skipped. A value that isn't a finite number (NaN, +Inf, -Inf) is kept as that
 *        text, since JSON has no such numbers. Lines that don't parse are skipped rather than failing the page.
 */
export const MAX_METRIC_SAMPLES = 5000;
const MAX_LABELS = 30;

export interface MetricSample {
  readonly name: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly value: number | string;
}

const NAME = /^[a-zA-Z_:][a-zA-Z0-9_:]*/;
const LABEL_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*/;

function wanted(name: string, keep: readonly string[]): boolean {
  return keep.some((entry) => (entry.endsWith("*") ? name.startsWith(entry.slice(0, -1)) : name === entry));
}

/** The labels in `{...}` from `start` (just after "{"): the labels and where the "}" ends, or undefined if malformed. */
function readLabels(line: string, start: number): { labels: Record<string, string>; end: number } | undefined {
  const labels: Record<string, string> = {};
  let at = start;
  for (;;) {
    while (line[at] === " " || line[at] === ",") {
      at += 1;
    }
    if (line[at] === "}") {
      return { labels, end: at + 1 };
    }
    const name = LABEL_NAME.exec(line.slice(at))?.[0];
    if (name === undefined || line[at + name.length] !== "=" || line[at + name.length + 1] !== "\"") {
      return undefined;
    }
    at += name.length + 2;
    let value = "";
    for (;;) {
      const char = line[at];
      if (char === undefined) {
        return undefined;
      }
      if (char === "\\") {
        const next = line[at + 1];
        value += next === "n" ? "\n" : next ?? "";
        at += 2;
        continue;
      }
      if (char === "\"") {
        at += 1;
        break;
      }
      value += char;
      at += 1;
    }
    if (Object.keys(labels).length >= MAX_LABELS) {
      return undefined;
    }
    labels[name] = value;
  }
}

function valueOf(text: string): number | string | undefined {
  if (text === "NaN" || text === "+Inf" || text === "-Inf") {
    return text;
  }
  const value = Number(text);
  return text !== "" && Number.isFinite(value) ? value : undefined;
}

/** The kept samples, in page order, at most MAX_METRIC_SAMPLES. */
export function prometheusSamples(text: string, keep: readonly string[]): MetricSample[] {
  const samples: MetricSample[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) {
      continue;
    }
    const name = NAME.exec(line)?.[0];
    if (name === undefined || !wanted(name, keep)) {
      continue;
    }
    let labels: Record<string, string> = {};
    let rest = line.slice(name.length);
    if (rest.startsWith("{")) {
      const read = readLabels(line, name.length + 1);
      if (read === undefined) {
        continue;
      }
      labels = read.labels;
      rest = line.slice(read.end);
    }
    const value = valueOf(rest.trim().split(/\s+/)[0] ?? "");
    if (value === undefined) {
      continue;
    }
    samples.push({ name, labels, value });
    if (samples.length >= MAX_METRIC_SAMPLES) {
      break;
    }
  }
  return samples;
}
