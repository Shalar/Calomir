/**
 * Purpose: Unit tests for uploaded icon files and names.
 * Responsibilities: Types come from the bytes; a hostile SVG is refused; raster size limits; name rules; names from
 *                   file names.
 * Dependencies: vitest, src/icons/custom-icon-file, src/errors/app-errors
 */
import { describe, expect, it } from "vitest";
import { InvalidInputError } from "../../src/errors/app-errors.js";
import { checkIconFile, ICON_NAME_PATTERN, iconNameFromFile } from "../../src/icons/custom-icon-file.js";
import { rasterSize } from "../../src/icons/raster-size.js";

const svg = (body: string): Uint8Array => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${body}</svg>`);

/** A PNG header with the given size (enough for the type and size checks). */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const refusal = (bytes: Uint8Array): string => {
  try {
    checkIconFile(bytes);
  } catch (caught: unknown) {
    if (caught instanceof InvalidInputError) {
      return caught.message;
    }
    throw caught;
  }
  return "accepted";
};

describe("uploaded icon files", () => {
  it("accepts a clean SVG and a small PNG, typed by their bytes", () => {
    expect(checkIconFile(svg('<rect width="10" height="10"/>')).mediaType).toBe("image/svg+xml");
    expect(checkIconFile(png(64, 64)).mediaType).toBe("image/png");
  });

  it("refuses SVGs that could run code or load other things", () => {
    expect(refusal(svg('<script>alert(1)</script>'))).toMatch(/SVG can't be used/);
    expect(refusal(svg('<rect onload="alert(1)" width="1" height="1"/>'))).toMatch(/SVG can't be used/);
    // Like downloaded icons, a reference to another resource is removed (repaired), never kept.
    expect(new TextDecoder().decode(checkIconFile(svg('<image href="https://evil.example/x.png"/>')).bytes)).not.toContain("evil.example");
  });

  it("refuses other files, empty files, huge files and big images", () => {
    expect(refusal(new TextEncoder().encode("#!/bin/sh\necho hi"))).toMatch(/isn't an SVG, PNG/);
    expect(refusal(new Uint8Array())).toMatch(/empty/);
    expect(refusal(new Uint8Array(1024 * 1024 + 1))).toMatch(/at most 1 MB/);
    expect(refusal(png(2048, 64))).toMatch(/1024×1024/);
    expect(rasterSize(png(300, 200), "image/png")).toEqual({ width: 300, height: 200 });
  });

  it("checks names and suggests them from file names", () => {
    for (const ok of ["plex", "my-app", "a", "app2"]) {
      expect(ICON_NAME_PATTERN.test(ok)).toBe(true);
    }
    for (const bad of ["", "-x", "x-", "My", "a_b", "a/b", "x".repeat(65)]) {
      expect(ICON_NAME_PATTERN.test(bad)).toBe(false);
    }
    expect(iconNameFromFile("My App (dark).PNG")).toBe("my-app-dark");
  });
});
