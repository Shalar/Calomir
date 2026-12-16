/**
 * Purpose: Unit tests for finding what in a widget's files would have the browser reach another site by itself.
 * Responsibilities: Connection hints and srcdoc are found however they're written (case, HTML character references,
 *                   JavaScript and CSS escapes); srcdoc only in pages; ordinary text passes.
 * Dependencies: vitest, ../../src/widgets/host/connection-hints
 */
import { describe, expect, it } from "vitest";
import { refusedWordIn } from "../../src/widgets/host/connection-hints.js";

describe("refusedWordIn", () => {
  it("finds connection hints, however they're written", () => {
    expect(refusedWordIn('<link rel="preconnect" href="https://x.example">', true)).toBe("preconnect");
    expect(refusedWordIn("<link rel=DNS-Prefetch href=//x.example>", true)).toBe("dns-prefetch");
    expect(refusedWordIn('<link rel="pre&#99;onnect">', true)).toBe("preconnect");
    expect(refusedWordIn('<link rel="dns&#x2d;prefetch">', true)).toBe("dns-prefetch");
    expect(refusedWordIn('link.rel = "pre\\x63onnect";', false)).toBe("preconnect");
    expect(refusedWordIn('link.rel = "pre\\u0063onnect";', false)).toBe("preconnect");
    expect(refusedWordIn('link.rel = "pre\\u{63}onnect";', false)).toBe("preconnect");
    expect(refusedWordIn('content: "pre\\63 onnect";', false)).toBe("preconnect");
  });

  it("refuses srcdoc in pages only: libraries name it in their scripts", () => {
    expect(refusedWordIn('<iframe srcdoc="<p>hi</p>"></iframe>', true)).toBe("srcdoc");
    expect(refusedWordIn('<iframe SRC&#68;OC="x">', true)).toBe("srcdoc");
    expect(refusedWordIn('const names = ["srcDoc", "src"];', false)).toBeUndefined();
  });

  it("passes ordinary files", () => {
    expect(refusedWordIn('<!doctype html><link rel="stylesheet" href="app.css"><link rel="modulepreload" href="app.js">', true)).toBeUndefined();
    expect(refusedWordIn('fetch("/x"); const prefetch = 1; const connect = "pre" + "load";', false)).toBeUndefined();
  });
});
