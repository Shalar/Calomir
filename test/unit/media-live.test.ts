/**
 * Purpose: Unit tests for live fragmented MP4: box headers checked however the bytes arrive, 64-bit sizes, and refusal
 *          of anything that isn't an MP4 stream's boxes of sane sizes.
 * Dependencies: vitest, ../../src/widgets/host/media-live
 */
import { describe, expect, it } from "vitest";
import { BoxReader } from "../../src/widgets/host/media-live.js";

const box = (type: string, body: number): Buffer => {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + body, 0);
  header.write(type, 4, "latin1");
  return Buffer.concat([header, Buffer.alloc(body, 1)]);
};
const big = (type: string, body: number): Buffer => {
  const header = Buffer.alloc(16);
  header.writeUInt32BE(1, 0);
  header.write(type, 4, "latin1");
  header.writeBigUInt64BE(BigInt(16 + body), 8);
  return Buffer.concat([header, Buffer.alloc(body, 2)]);
};
const feed = (bytes: Buffer, size: number): void => {
  const reader = new BoxReader();
  for (let at = 0; at < bytes.length; at += size) {
    reader.push(bytes.subarray(at, at + size));
  }
};

describe("live fragmented MP4", () => {
  const stream = Buffer.concat([box("ftyp", 16), box("moov", 600), box("moof", 100), big("mdat", 5000), box("moof", 100), box("mdat", 3000)]);

  it("passes an MP4 stream's boxes however its bytes arrive", () => {
    for (const size of [1, 3, 7, 64, 1000, stream.length]) {
      expect(() => { feed(stream, size); }, String(size)).not.toThrow();
    }
  });

  it("refuses a stream that doesn't start as an MP4, a foreign box, an endless one, or one too big", () => {
    expect(() => { feed(Buffer.concat([box("moof", 10), box("ftyp", 16)]), 7); }).toThrow("doesn't start as an MP4");
    expect(() => { feed(Buffer.from("<!doctype html><script>alert(1)</script>"), 5); }).toThrow();
    expect(() => { feed(Buffer.concat([box("ftyp", 16), box("html", 20)]), 3); }).toThrow("doesn't pass on");
    const endless = Buffer.alloc(8);
    endless.write("mdat", 4, "latin1");
    expect(() => { feed(Buffer.concat([box("ftyp", 16), endless]), 4); }).toThrow("doesn't pass on");
    const huge = Buffer.alloc(8);
    huge.writeUInt32BE(20 * 1024 * 1024, 0);
    huge.write("mdat", 4, "latin1");
    expect(() => { feed(Buffer.concat([box("ftyp", 16), huge]), 4); }).toThrow("doesn't pass on");
    expect(() => { feed(Buffer.concat([box("ftyp", 16), Buffer.from([0, 0, 0, 4]), Buffer.from("moof")]), 2); }).toThrow("doesn't pass on");
  });
});
