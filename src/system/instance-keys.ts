/**
 * Purpose: Gives each dashboard instance a stable Ed25519 key pair, kept on the data volume.
 * Responsibilities: Generate the key once (mode 0600), load it on later starts, and expose the public key.
 * Public APIs: InstanceKeys
 * Dependencies: node:crypto, node:fs, ../config/data-paths
 * Notes: Not used by the MVP; it exists so IdP pairing and permission-scoped keys can be added later
 *        without changing instance identity. The private key never leaves the data volume.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { DataPaths } from "../config/data-paths.js";

export class InstanceKeys {
  private constructor(private readonly privateKey: KeyObject) {}

  public static ensure(paths: DataPaths): InstanceKeys {
    const file = paths.instanceKeyFile;
    if (existsSync(file)) {
      return new InstanceKeys(createPrivateKey(readFileSync(file, "utf8")));
    }
    const { privateKey } = generateKeyPairSync("ed25519");
    writeFileSync(file, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
    return new InstanceKeys(privateKey);
  }

  public get publicKeyPem(): string {
    return createPublicKey(this.privateKey).export({ type: "spki", format: "pem" }).toString();
  }
}
