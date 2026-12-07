/**
 * Purpose: Unit tests for release tags and channels (the update checker).
 * Responsibilities: Parsing with and without "v", refusing other tags, ordering across stages, channel membership.
 * Dependencies: vitest, src/updates/release-version
 */
import { describe, expect, it } from "vitest";
import { channelOf, compareReleases, onChannel, parseRelease, type ReleaseVersion } from "../../src/updates/release-version.js";

const v = (tag: string): ReleaseVersion => {
  const parsed = parseRelease(tag);
  if (parsed === undefined) {
    throw new Error(`not a release: ${tag}`);
  }
  return parsed;
};

describe("release versions", () => {
  it("parses release tags and ignores anything else", () => {
    expect(v("v1.2.3")).toMatchObject({ major: 1, minor: 2, patch: 3, stage: "release", text: "1.2.3" });
    expect(v("1.3.0-beta.2")).toMatchObject({ stage: "beta", build: 2, text: "1.3.0-beta.2" });
    expect(v("v1.0.0-rc")).toMatchObject({ stage: "rc", build: 0 });
    for (const tag of ["latest", "v1.2", "v1.2.3-dev", "widget-sdk-v1.0.0", "v1.2.3-beta.x"]) {
      expect(parseRelease(tag)).toBeUndefined();
    }
  });

  it("orders alpha < beta < rc < release, then by number", () => {
    const sorted = ["v1.0.0", "v1.0.0-beta.10", "v1.0.0-alpha.1", "v1.0.0-rc.1", "v0.9.9", "v1.0.0-beta.2", "v1.0.1-alpha.1"]
      .map(v).sort(compareReleases).map((version) => version.text);
    expect(sorted).toEqual(["0.9.9", "1.0.0-alpha.1", "1.0.0-beta.2", "1.0.0-beta.10", "1.0.0-rc.1", "1.0.0", "1.0.1-alpha.1"]);
  });

  it("starts someone on the channel of the version they run", () => {
    expect([channelOf("1.1.0-alpha.9"), channelOf("1.1.0-beta.1"), channelOf("1.1.0-rc.2"), channelOf("1.1.0"), channelOf("not a version")]).toEqual(["cuttingEdge", "semiStable", "semiStable", "stable", "stable"]);
  });

  it("puts releases on the channels that include them", () => {
    expect([onChannel(v("v1.0.0"), "stable"), onChannel(v("v1.0.0"), "semiStable"), onChannel(v("v1.0.0"), "cuttingEdge")]).toEqual([true, true, true]);
    expect([onChannel(v("v1.0.0-rc.1"), "stable"), onChannel(v("v1.0.0-rc.1"), "semiStable"), onChannel(v("v1.0.0-beta.1"), "semiStable")]).toEqual([false, true, true]);
    expect([onChannel(v("v1.0.0-alpha.1"), "semiStable"), onChannel(v("v1.0.0-alpha.1"), "cuttingEdge")]).toEqual([false, true]);
  });
});
