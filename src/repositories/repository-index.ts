/**
 * Purpose: The package repository format: the signed index (index.json + index.json.sig) and its checks.
 * Responsibilities: Parse a pinned public key ("ed25519:<base64 of the 32-byte key>"), verify the Ed25519 signature
 *                   of index.json's exact bytes, validate the index (format, name, generated/expiry times, packages),
 *                   refuse an expired index or one older than the last one seen, and resolve a package's address
 *                   relative to the index (same origin, no "..").
 * Public APIs: repositoryIndexSchema, RepositoryIndex, RepositoryEntry, PackageKind, parsePublicKey, verifyIndex,
 *              entryUrl, MAX_INDEX_BYTES, MAX_SIGNATURE_BYTES, REPOSITORY_FORMAT, publicKeySchema
 * Dependencies: node:crypto, zod, ../errors/app-errors
 * Notes: Signature first, JSON second: nothing in an unsigned index is ever parsed. Every package also carries its
 *        sha256 and size, which bind the zip to the signed index; the strict readers check the zip afterwards.
 */
import { createPublicKey, verify, type KeyObject } from "node:crypto";
import { z } from "zod";
import { RepositoryError } from "../errors/app-errors.js";

export const REPOSITORY_FORMAT = "calomir-repository/1";
export const MAX_INDEX_BYTES = 1024 * 1024;
export const MAX_SIGNATURE_BYTES = 1024;
/** The largest package a repository may list: the theme bundle limit (widgets are capped lower by their reader). */
const MAX_ENTRY_BYTES = 6 * 1024 * 1024;

/** DER prefix of an Ed25519 SubjectPublicKeyInfo; the raw 32-byte key follows. */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export const publicKeySchema = z.string().trim().regex(/^ed25519:[A-Za-z0-9+/]{43}=$/);

const segment = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;
const entrySchema = z.object({
  kind: z.enum(["widget", "theme"]),
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/),
  title: z.string().trim().min(1).max(128),
  description: z.string().max(1000).optional(),
  path: z.string().max(300).refine((path) => path.split("/").every((part) => segment.test(part)), "A relative path of plain segments."),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().positive().max(MAX_ENTRY_BYTES),
}).strict();

export const repositoryIndexSchema = z.object({
  format: z.literal(REPOSITORY_FORMAT),
  name: z.string().trim().min(1).max(128),
  generatedAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
  packages: z.array(entrySchema).max(1000),
}).strict().refine((index) => new Set(index.packages.map((entry) => `${entry.kind}:${entry.id}`)).size === index.packages.length, "Each package is listed once.");

export type RepositoryIndex = z.infer<typeof repositoryIndexSchema>;
export type RepositoryEntry = RepositoryIndex["packages"][number];
export type PackageKind = RepositoryEntry["kind"];

/** The key object for a pinned "ed25519:<base64>" key; refuses anything else. */
export function parsePublicKey(text: string): KeyObject {
  const parsed = publicKeySchema.safeParse(text);
  const raw = parsed.success ? Buffer.from(parsed.data.slice("ed25519:".length), "base64") : Buffer.alloc(0);
  if (raw.length !== 32) {
    throw new RepositoryError("bad_signature", "The public key isn't an Ed25519 key (ed25519:<base64>).");
  }
  return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: "der", type: "spki" });
}

/**
 * Verifies and validates an index. `previous` is the generatedAt of the last index accepted from this repository;
 * an older one is refused so a repository (or someone in between) can't roll back to a known-bad version.
 */
export function verifyIndex(bytes: Uint8Array, signature: Uint8Array, publicKey: string, previous: Date | null, now: Date = new Date()): RepositoryIndex {
  const decoded = Buffer.from(Buffer.from(signature).toString("ascii").trim(), "base64");
  if (decoded.length !== 64 || !verify(null, bytes, parsePublicKey(publicKey), decoded)) {
    throw new RepositoryError("bad_signature", "The repository's index isn't signed with its pinned key.");
  }
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    throw new RepositoryError("bad_index", "The repository's index isn't valid JSON.");
  }
  const parsed = repositoryIndexSchema.safeParse(json);
  if (!parsed.success) {
    throw new RepositoryError("bad_index", "The repository's index isn't in the Calomir repository format.");
  }
  const index = parsed.data;
  if (new Date(index.expiresAt).getTime() <= now.getTime()) {
    throw new RepositoryError("expired", "The repository's index has expired; its publisher needs to sign a new one.");
  }
  if (previous !== null && new Date(index.generatedAt).getTime() < previous.getTime()) {
    throw new RepositoryError("rollback", "The repository's index is older than the one Calomir already has.");
  }
  return index;
}

/** A package's address: relative to the index, on the same origin. */
export function entryUrl(indexUrl: string, entry: RepositoryEntry): string {
  const base = new URL(indexUrl);
  const url = new URL(entry.path, base);
  if (url.origin !== base.origin) {
    throw new RepositoryError("bad_index", "A package lies outside the repository.");
  }
  return url.toString();
}
