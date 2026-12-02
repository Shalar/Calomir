/**
 * Purpose: The update checker's answer, as Settings → System → Updates and the update notice read it.
 * Responsibilities: Mirror GET /api/admin/updates.
 * Public APIs: UpdatesView, ReleaseChannel, RELEASE_CHANNELS
 * Dependencies: none
 * Notes: The server (src/updates) is the source of truth.
 */
export const RELEASE_CHANNELS = ["stable", "semiStable", "cuttingEdge"] as const;
export type ReleaseChannel = (typeof RELEASE_CHANNELS)[number];

export interface UpdatesView {
  readonly current: string;
  readonly channel: ReleaseChannel;
  readonly checkedAt: string | null;
  readonly available: {
    readonly version: string;
    readonly tag: string;
    readonly url: string;
    readonly notes: string;
    readonly publishedAt: string | null;
    readonly image: string;
  } | null;
  readonly dismissedVersion: string | null;
}
