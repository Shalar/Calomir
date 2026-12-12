/**
 * Purpose: Unit tests for what people's own sources rest on: pseudonyms (gemstone or mineral plus a mythical creature,
 *          stable, keyed, repeats numbered), the vault's keyed hash, and fetch that reaches public addresses only.
 * Dependencies: vitest, ../../src/widgets/host (pseudonyms, public-fetch), ../../src/secrets/secret-vault
 */
import { describe, expect, it } from "vitest";
import { SecretVault } from "../../src/secrets/secret-vault.js";
import { CREATURES, GEMSTONES, numberRepeats, pseudonymFromHash } from "../../src/widgets/host/pseudonyms.js";
import { isPrivateConnectionError, publicFetch } from "../../src/widgets/host/public-fetch.js";

describe("pseudonyms", () => {
  const vault = SecretVault.withKey(Buffer.alloc(32, 7));
  const other = SecretVault.withKey(Buffer.alloc(32, 8));

  it("are a gemstone or mineral and a mythical creature, stable for an id and this instance's key", () => {
    const name = pseudonymFromHash(vault.keyedHash("pseudonym", "id-1"));
    const [stone, creature] = name.split(" ");
    expect(GEMSTONES).toContain(stone);
    expect(CREATURES).toContain(creature);
    expect(pseudonymFromHash(vault.keyedHash("pseudonym", "id-1"))).toBe(name);
  });

  it("depend on the key and the purpose, so they can't be worked out elsewhere", () => {
    expect(vault.keyedHash("pseudonym", "id-1").equals(other.keyedHash("pseudonym", "id-1"))).toBe(false);
    expect(vault.keyedHash("pseudonym", "id-1").equals(vault.keyedHash("other", "id-1"))).toBe(false);
    const names = new Set(Array.from({ length: 200 }, (_, index) => pseudonymFromHash(vault.keyedHash("pseudonym", `id-${String(index)}`))));
    expect(names.size).toBeGreaterThan(150);
  });

  it("number repeats within a list", () => {
    expect(numberRepeats(["Garnet Griffin", "Opal Kraken", "Garnet Griffin", "Garnet Griffin"])).toEqual(["Garnet Griffin", "Opal Kraken", "Garnet Griffin 2", "Garnet Griffin 3"]);
  });
});

describe("publicFetch", () => {
  it("refuses private IP addresses and names that resolve to them, before connecting", async () => {
    for (const url of ["http://127.0.0.1:8999/", "http://[::1]:8999/", "http://10.0.0.1:8999/", "http://localhost:8999/", "http://[::ffff:127.0.0.1]:8999/", "http://[64:ff9b::a9fe:a9fe]/"]) {
      const failure = await publicFetch(url, { signal: AbortSignal.timeout(5000) }).then(() => undefined, (error: unknown) => error);
      expect(isPrivateConnectionError(failure), url).toBe(true);
    }
  });

  it("tells other failures apart", () => {
    expect(isPrivateConnectionError(new TypeError("fetch failed", { cause: new Error("ECONNREFUSED") }))).toBe(false);
  });
});
