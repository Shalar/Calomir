/**
 * Purpose: Unit tests for reading uploaded widget packages with the strict zip reader.
 * Responsibilities: A good package is read; hostile archives are refused with a plain reason: prepended data, a file
 *                   that inflates past its limit (zip bomb), a damaged checksum, a link, a disallowed
 *                   path or type, an unsafe SVG and a PNG that isn't one.
 * Dependencies: vitest, fflate, src/widgets/host/widget-package-reader, src/errors/app-errors, ../support/widget-packages
 */
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { InvalidInputError } from "../../src/errors/app-errors.js";
import { readWidgetPackage } from "../../src/widgets/host/widget-package-reader.js";
import { calendarManifest, zipPackage } from "../support/widget-packages.js";

const manifest = { ...calendarManifest(), ui: { entry: "index.html", minHeight: 100 } };
const good = (): Uint8Array => zipPackage(manifest, { "ui/index.html": "<!doctype html><title>w</title>" });

function refusal(zip: Uint8Array): string {
  try {
    readWidgetPackage(zip);
  } catch (caught: unknown) {
    if (caught instanceof InvalidInputError) {
      return [caught.message, ...caught.issues].join(" ");
    }
    throw caught;
  }
  return "accepted";
}

/** The offset of the central directory entry named `name`. */
function centralEntry(zip: Uint8Array, name: string): number {
  const text = Buffer.from(zip);
  for (let offset = 0; offset < zip.length - 4; offset += 1) {
    if (text.readUInt32LE(offset) === 0x02014b50 && text.toString("latin1", offset + 46, offset + 46 + name.length) === name) {
      return offset;
    }
  }
  throw new Error(`no central entry for ${name}`);
}

describe("widget package reader", () => {
  it("reads a good package", () => {
    const read = readWidgetPackage(good());
    expect([...read.files.keys()]).toEqual(["index.html"]);
    expect(read.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses prepended data (self-extracting or polyglot files)", () => {
    const zip = good();
    const prefixed = new Uint8Array(zip.length + 16);
    prefixed.set(zip, 16);
    expect(refusal(prefixed)).not.toBe("accepted");
  });

  it("refuses a file that would inflate past its limit", () => {
    const bomb = zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)), "ui/index.html": strToU8("<!doctype html>"), "ui/app.js": new Uint8Array(3 * 1024 * 1024) }, { level: 9 });
    expect(bomb.length).toBeLessThan(100_000);
    expect(refusal(bomb)).toMatch(/larger than/);
  });

  it("refuses a damaged checksum and a link", () => {
    const damaged = good();
    const crcAt = centralEntry(damaged, "ui/index.html") + 16;
    damaged[crcAt] = (damaged[crcAt] ?? 0) ^ 0xff;
    expect(refusal(damaged)).not.toBe("accepted");

    const linked = good();
    // Unix mode in the external attributes' high bits: a symbolic link (0o120777).
    Buffer.from(linked.buffer, linked.byteOffset).writeUInt32LE((0o120777 << 16) >>> 0, centralEntry(linked, "ui/index.html") + 38);
    Buffer.from(linked.buffer, linked.byteOffset).writeUInt16LE(3 << 8, centralEntry(linked, "ui/index.html") + 4);
    expect(refusal(linked)).toMatch(/plain file/);
  });

  it("refuses disallowed paths and types in plain words", () => {
    expect(refusal(zipPackage(manifest, { "ui/index.html": "x", "ui/tool.exe": "x" }))).toContain("file type isn't allowed");
    expect(refusal(zipPackage(manifest, { "ui/index.html": "x", "other/readme.txt": "x" }))).toContain("only manifest.json and files under ui/");
  });

  it("refuses an unsafe SVG and a PNG that isn't one", () => {
    expect(refusal(zipPackage(manifest, { "ui/index.html": "x", "ui/logo.svg": '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' }))).toContain("SVG can't be used");
    expect(refusal(zipPackage(manifest, { "ui/index.html": "x", "ui/logo.png": "<html>not a png</html>" }))).toContain("isn't a PNG");
  });

  it("refuses files that would have the browser reach another site by itself", () => {
    expect(refusal(zipPackage(manifest, { "ui/index.html": '<link rel="preconnect" href="https://x.example">' }))).toContain("ui/index.html: this file can't be used: it asks the browser to connect to another site (preconnect)");
    expect(refusal(zipPackage(manifest, { "ui/index.html": "x", "ui/app.js": 'link.rel = "dns-pre\\x66etch";' }))).toContain("(dns-prefetch)");
    expect(refusal(zipPackage(manifest, { "ui/index.html": "x", "ui/app.css": "/* preconnect */" }))).toContain("ui/app.css");
    expect(refusal(zipPackage(manifest, { "ui/index.html": "<iframe srcdoc='<p>x</p>'></iframe>" }))).toContain("inline HTML (srcdoc)");
    // A script that only names the attribute (a library's table of attributes) is fine.
    expect(refusal(zipPackage(manifest, { "ui/index.html": "x", "ui/app.js": 'const names = ["srcDoc"];' }))).toBe("accepted");
  });
});
