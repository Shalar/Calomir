/**
 * Purpose: Release versions and channels for the update checker.
 * Responsibilities: Parse release tags ("v1.2.3", "v1.3.0-beta.2", "1.3.0-rc.1", "v2.0.0-alpha.4"), order them,
 *                   and decide which channel a release belongs to.
 * Public APIs: ReleaseVersion, ReleaseChannel, RELEASE_CHANNELS, parseRelease, compareReleases, onChannel, channelOf
 * Dependencies: none
 * Notes: Stable gets full releases only; semi-stable adds betas and release candidates (feature-frozen); cutting
 *        edge adds alphas. Within a version, alpha < beta < rc < the release. A tag that doesn't follow this
 *        format is ignored, so stray tags can never be offered as updates.
 */
export const RELEASE_CHANNELS = ["stable", "semiStable", "cuttingEdge"] as const;
export type ReleaseChannel = (typeof RELEASE_CHANNELS)[number];

const STAGES = ["alpha", "beta", "rc", "release"] as const;
type Stage = (typeof STAGES)[number];

export interface ReleaseVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly stage: Stage;
  /** The pre-release number ("beta.2" → 2; 0 when absent or for full releases). */
  readonly build: number;
  /** As written without a leading "v", e.g. "1.3.0-beta.2". */
  readonly text: string;
}

const PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)(?:\.(\d+))?)?$/;

export function parseRelease(tag: string): ReleaseVersion | undefined {
  const match = PATTERN.exec(tag.trim());
  if (match === null) {
    return undefined;
  }
  const [, major = "0", minor = "0", patch = "0", stage, build] = match;
  return {
    major: Number(major), minor: Number(minor), patch: Number(patch),
    stage: (stage ?? "release") as Stage, build: build === undefined ? 0 : Number(build),
    text: tag.trim().replace(/^v/, ""),
  };
}

/** Negative when `a` is older than `b`, positive when newer, 0 when the same. */
export function compareReleases(a: ReleaseVersion, b: ReleaseVersion): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch
    || STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage) || a.build - b.build;
}

/** The channel a version comes from: what someone running it should hear about by default. */
export function channelOf(version: string): ReleaseChannel {
  const stage = parseRelease(version)?.stage;
  return stage === "alpha" ? "cuttingEdge" : stage === "beta" || stage === "rc" ? "semiStable" : "stable";
}

export function onChannel(version: ReleaseVersion, channel: ReleaseChannel): boolean {
  switch (channel) {
    case "stable":
      return version.stage === "release";
    case "semiStable":
      return version.stage !== "alpha";
    case "cuttingEdge":
      return true;
  }
}
