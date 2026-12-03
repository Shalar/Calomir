#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Purpose: Builds and signs a Calomir package repository: zips of widgets and themes, index.json and index.json.sig.
 * Responsibilities: keygen (a new Ed25519 key pair: the public key for admins, the private key for your CI secret),
 *                   build (zip packages/widgets/<id>/ and packages/themes/<id>/ into public/, write public/index.json
 *                   with each zip's sha256 and size and an expiry), sign (sign public/index.json with the private key
 *                   from CALOMIR_REPO_KEY).
 * Usage: node calomir-repo.mjs keygen | build [--days 30] | sign   (run from the repository folder, or pass --root <dir>)
 * Dependencies: Node.js 20 or later only (node:crypto, node:zlib, node:fs).
 * Notes: Zips are written with a fixed timestamp, so the same files give the same zip and sha256. A widget's id,
 *        version, title and description come from its manifest.json; a theme's from calomir-package.json next to its
 *        theme.json (that file isn't put in the zip). Calomir refuses an index past its expiry, so rebuild and sign
 *        regularly (the workflow does weekly).
 */
import { createHash, createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { deflateRawSync } from "node:zlib";

const args = process.argv.slice(2);
const option = (name, fallback) => { const at = args.indexOf(`--${name}`); return at === -1 ? fallback : args[at + 1]; };
const root = option("root", process.cwd());
const out = join(root, "public");
const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

function fail(message) {
  console.error(`calomir-repo: ${message}`);
  process.exit(1);
}

// --- zip (deflate, fixed time) ---
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) { c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return c >>> 0; });
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8); }
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const packed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x0800, 6); header.writeUInt16LE(8, 8);
    header.writeUInt16LE(0, 10); header.writeUInt16LE(0x21, 12); header.writeUInt32LE(crc, 14); header.writeUInt32LE(packed.length, 18);
    header.writeUInt32LE(data.length, 22); header.writeUInt16LE(nameBytes.length, 26); header.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10); central.writeUInt16LE(0, 12); central.writeUInt16LE(0x21, 14); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(header, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += header.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** Every file under `dir` (no dotfiles), with forward-slash names, sorted. */
function filesOf(dir, skip = []) {
  const found = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) { continue; }
      const full = join(current, entry.name);
      if (entry.isDirectory()) { walk(full); } else if (entry.isFile()) {
        const name = relative(dir, full).split(sep).join("/");
        if (!skip.includes(name)) { found.push({ name, data: readFileSync(full) }); }
      }
    }
  };
  walk(dir);
  return found.sort((a, b) => (a.name < b.name ? -1 : 1));
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return fail(`${file} isn't readable JSON.`); }
}

function packagesOf(kind) {
  const dir = join(root, "packages", `${kind}s`);
  if (!existsSync(dir)) { return []; }
  return readdirSync(dir).filter((name) => !name.startsWith(".") && statSync(join(dir, name)).isDirectory()).map((folder) => {
    const source = join(dir, folder);
    const meta = kind === "widget" ? readJson(join(source, "manifest.json")) : readJson(join(source, "calomir-package.json"));
    const id = kind === "widget" ? meta.id : folder;
    const title = kind === "widget" ? meta.title : meta.title ?? readJson(join(source, "theme.json")).name;
    if (!ID.test(String(id))) { fail(`${kind} "${folder}": the id must be lowercase letters, digits, - and _.`); }
    if (!VERSION.test(String(meta.version))) { fail(`${kind} "${folder}": the version must look like 1.2.3.`); }
    if (typeof title !== "string" || title.trim() === "") { fail(`${kind} "${folder}" needs a title.`); }
    const bytes = zip(filesOf(source, kind === "theme" ? ["calomir-package.json"] : []));
    const path = `${kind}s/${id}/${id}-${meta.version}.zip`;
    mkdirSync(join(out, `${kind}s`, id), { recursive: true });
    writeFileSync(join(out, path), bytes);
    return {
      kind, id, version: meta.version, title: title.trim().slice(0, 128), ...(typeof meta.description === "string" ? { description: meta.description.slice(0, 1000) } : {}),
      path, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length,
    };
  });
}

function build() {
  const settings = existsSync(join(root, "repository.json")) ? readJson(join(root, "repository.json")) : {};
  const days = Number(option("days", settings.expiryDays ?? 30));
  if (!Number.isInteger(days) || days < 1 || days > 365) { fail("--days must be between 1 and 365."); }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const now = new Date();
  const packages = [...packagesOf("widget"), ...packagesOf("theme")];
  const index = {
    format: "calomir-repository/1", name: String(settings.name ?? "My Calomir packages").slice(0, 128),
    generatedAt: now.toISOString(), expiresAt: new Date(now.getTime() + days * 86_400_000).toISOString(), packages,
  };
  writeFileSync(join(out, "index.json"), `${JSON.stringify(index, null, 2)}\n`);
  writeFileSync(join(out, ".nojekyll"), "");
  console.log(`Built ${String(packages.length)} package(s) into public/; the index expires ${index.expiresAt}.`);
}

function signIndex() {
  const pem = process.env.CALOMIR_REPO_KEY;
  if (pem === undefined || pem.trim() === "") { fail("Set CALOMIR_REPO_KEY to the private key from keygen."); }
  const file = join(out, "index.json");
  if (!existsSync(file)) { fail("Run build first."); }
  writeFileSync(`${file}.sig`, sign(null, readFileSync(file), createPrivateKey(pem)).toString("base64"));
  console.log("Signed public/index.json.");
}

function keygen() {
  const pair = generateKeyPairSync("ed25519");
  const publicKey = `ed25519:${pair.publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64")}`;
  console.log("Public key (give this to Calomir admins with your index address):\n");
  console.log(`  ${publicKey}\n`);
  console.log("Private key (store it as the CALOMIR_REPO_KEY secret; never commit it):\n");
  console.log(pair.privateKey.export({ format: "pem", type: "pkcs8" }));
}

const commands = { keygen, build, sign: signIndex };
const command = commands[args[0]];
if (command === undefined) { fail("Usage: node calomir-repo.mjs keygen | build [--days 30] | sign [--root <dir>]"); }
command();
