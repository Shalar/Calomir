/**
 * Purpose: Whether each menu app answers, for the up/down badges on menu icons (menu.status).
 * Responsibilities: Check an item at its ping address from the server, at most once a minute, sharing a check among
 *                   viewers asking at once; report "up" (it answered below 500) or "down". Items without a ping
 *                   address get no badge: the server often can't reach an app's public address from inside Docker.
 * Public APIs: MenuStatusService, AppStatus
 * Dependencies: @nestjs/common, ../widgets/host/service-http, ./menu-types
 * Notes: Checks run only when someone with menu.status asks (the sidebar does, while badges are shown), never in the
 *        background. They send no credentials, follow no redirects and never read the answer, like a widget's status
 *        check; the addresses are the admin's own. Held in memory only.
 */
import { Inject, Injectable } from "@nestjs/common";
import { ServiceHttp } from "../widgets/host/service-http.js";
import type { SnapshotEntry } from "./menu-types.js";

export type AppStatus = "up" | "down";

const FRESH_MS = 60_000;
const MAX_ENTRIES = 2000;

interface Checked {
  readonly status: AppStatus;
  readonly at: number;
}

@Injectable()
export class MenuStatusService {
  private readonly checked = new Map<string, Checked>();
  private readonly running = new Map<string, Promise<AppStatus>>();

  public constructor(@Inject(ServiceHttp) private readonly http: ServiceHttp) {}

  /** The status of each of these (visible) items that has a ping address, by id. */
  public async statusOf(items: readonly SnapshotEntry[]): Promise<Record<string, AppStatus>> {
    const results = await Promise.all(items.flatMap((item) => {
      const address = item.pingUrl;
      return item.kind === "item" && address !== null ? [this.check(address).then((status) => [item.id, status] as const)] : [];
    }));
    return Object.fromEntries(results);
  }

  private async check(address: string): Promise<AppStatus> {
    const known = this.checked.get(address);
    if (known !== undefined && Date.now() - known.at < FRESH_MS) {
      return known.status;
    }
    const pending = this.running.get(address);
    if (pending !== undefined) {
      return pending;
    }
    const url = new URL(address);
    const attempt = this.http.status({ baseUrl: url.origin, path: url.pathname, query: url.searchParams, headers: {} })
      .then((answer): AppStatus => (answer.up ? "up" : "down"), (): AppStatus => "down")
      .then((status) => {
        this.checked.delete(address);
        this.checked.set(address, { status, at: Date.now() });
        while (this.checked.size > MAX_ENTRIES) {
          const oldest = this.checked.keys().next().value;
          if (oldest === undefined) {
            break;
          }
          this.checked.delete(oldest);
        }
        return status;
      })
      .finally(() => { this.running.delete(address); });
    this.running.set(address, attempt);
    return attempt;
  }
}
