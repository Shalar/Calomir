/**
 * Purpose: Unit tests for InstanceKeys: generated once, owner-only, stable across loads.
 */
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DataPaths } from "../../src/config/data-paths.js";
import { InstanceKeys } from "../../src/system/instance-keys.js";

describe("instance keys", () => {
  const directory = mkdtempSync(join(tmpdir(), "calomir-keys-"));
  afterEach(() => { rmSync(directory, { recursive: true, force: true }); });

  it("generates a private key once and keeps it", () => {
    const paths = new DataPaths(directory);
    const first = InstanceKeys.ensure(paths).publicKeyPem;
    const second = InstanceKeys.ensure(paths).publicKeyPem;
    expect(second).toBe(first);
    expect(first).toContain("BEGIN PUBLIC KEY");
    expect(statSync(paths.instanceKeyFile).mode & 0o077).toBe(0);
  });
});
