/**
 * Purpose: Shares outside services' responses between users for a short time.
 * Responsibilities: Store projected, unfiltered responses by service (address and secret), action and parameters
 *                   until they expire; forget everything when a secret changes.
 * Public APIs: ResponseCache
 * Dependencies: none
 * Notes: Held in server memory only and never sent as is: every read is filtered for the viewer first
 *        (OutboundCallService). Bounded in size; the oldest entries go first.
 */
const MAX_ENTRIES = 500;

interface Entry {
  readonly expires: number;
  readonly data: unknown;
}

export class ResponseCache {
  private readonly entries = new Map<string, Entry>();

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
      this.entries.delete(key);
      return undefined;
    }
    return entry.data;
  }

  public set(key: string, data: unknown, seconds: number): void {
    if (seconds <= 0) {
      return;
    }
    this.entries.delete(key);
    this.entries.set(key, { expires: Date.now() + seconds * 1000, data });
    while (this.entries.size > MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.entries.delete(oldest);
    }
  }

  /** Forgets everything (a secret's value or allowed addresses changed). */
  public clear(): void {
    this.entries.clear();
  }
}
