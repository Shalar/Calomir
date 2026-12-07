/**
 * Purpose: Shares outside services' responses between users for a short time.
 * Responsibilities: Store projected, unfiltered responses by service (address and secret), action and parameters
 *                   until they expire; forget everything when a secret changes.
 * Public APIs: ResponseCache
 * Dependencies: none
 * Notes: Held in server memory only and never sent as is: every read is filtered for the viewer first
 *        (OutboundCallService). Bounded in entries and in (approximate) memory; the oldest entries go first, and an
 *        entry larger than a quarter of the budget isn't kept at all.
 */
const MAX_ENTRIES = 500;
/** Roughly how much response data the cache holds, counted as UTF-16 characters of its JSON (or string) form. */
const MAX_CHARS = 32 * 1024 * 1024;

interface Entry {
  readonly expires: number;
  readonly data: unknown;
  readonly size: number;
}

function sizeOf(data: unknown): number {
  if (typeof data === "string") {
    return data.length;
  }
  try {
    // JSON.stringify returns undefined for undefined and functions, though its type says string.
    const json = JSON.stringify(data) as string | undefined;
    return json === undefined ? 0 : json.length;
  } catch {
    return MAX_CHARS;
  }
}

export class ResponseCache {
  private readonly entries = new Map<string, Entry>();
  private total = 0;

  public static keyOf(service: string, action: string, params: Readonly<Record<string, string>>): string {
    const sorted = Object.keys(params).sort().map((name) => [name, params[name] ?? ""]);
    return `${service}|${action}|${JSON.stringify(sorted)}`;
  }

  public get(key: string): unknown {
    const entry = this.entries.get(key);
    if (entry === undefined) {
      return undefined;
    }
    if (entry.expires <= Date.now()) {
      this.remove(key);
      return undefined;
    }
    return entry.data;
  }

  public set(key: string, data: unknown, seconds: number): void {
    if (seconds <= 0) {
      return;
    }
    this.remove(key);
    const size = sizeOf(data);
    if (size > MAX_CHARS / 4) {
      return;
    }
    this.entries.set(key, { expires: Date.now() + seconds * 1000, data, size });
    this.total += size;
    while (this.entries.size > MAX_ENTRIES || this.total > MAX_CHARS) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.remove(oldest);
    }
  }

  /** Forgets every answer from one source (a person signed out, or signed in as someone else). */
  public forgetSource(service: string): void {
    for (const key of [...this.entries.keys()].filter((candidate) => candidate.startsWith(`${service}|`))) {
      this.remove(key);
    }
  }

  /** Forgets everything (a secret's value or allowed addresses changed). */
  public clear(): void {
    this.entries.clear();
    this.total = 0;
  }

  private remove(key: string): void {
    const entry = this.entries.get(key);
    if (entry !== undefined) {
      this.entries.delete(key);
      this.total -= entry.size;
    }
  }
}
