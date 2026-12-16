/**
 * Purpose: Unit tests for reading camera streams: finding the boundary, splitting an MJPEG stream into frames however
 *          its bytes arrive, keeping only JPEG and PNG frames of a sane size, and framing them back up.
 * Dependencies: vitest, ../../src/widgets/host/media-frames
 */
import { describe, expect, it } from "vitest";
import { boundaryOf, FrameReader, framePart, frameType, MAX_FRAME_BYTES, MEDIA_BOUNDARY } from "../../src/widgets/host/media-frames.js";

const jpeg = (fill: number, size = 32): Buffer => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size, fill)]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16, 1)]);
const part = (boundary: string, type: string, body: Buffer): Buffer => Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: ${type}\r\nContent-Length: ${String(body.length)}\r\n\r\n`), body, Buffer.from("\r\n")]);

describe("camera streams", () => {
  it("find the boundary of an MJPEG stream, and nothing else", () => {
    expect(boundaryOf("multipart/x-mixed-replace;boundary=boundarydonotcross")).toBe("boundarydonotcross");
    expect(boundaryOf("multipart/x-mixed-replace; boundary=\"--myboundary\"")).toBe("myboundary");
    expect(boundaryOf("image/jpeg")).toBeUndefined();
    expect(boundaryOf("text/html; boundary=x")).toBeUndefined();
    expect(boundaryOf(null)).toBeUndefined();
  });

  it("split into frames however the bytes arrive, keeping only images by their bytes", () => {
    const stream = Buffer.concat([
      part("b", "image/jpeg", jpeg(1)),
      part("b", "text/html", Buffer.from("<script>alert(1)</script>")),
      part("b", "image/jpeg", Buffer.from("<html>not what it says</html>")),
      part("b", "image/png", png),
      part("b", "image/jpeg", jpeg(2)),
      Buffer.from("--b"),
    ]);
    for (const size of [1, 7, 64, stream.length]) {
      const reader = new FrameReader("b");
      const frames: Uint8Array[] = [];
      for (let at = 0; at < stream.length; at += size) {
        frames.push(...reader.push(stream.subarray(at, at + size)));
      }
      expect(frames.map((frame) => frameType(frame)), String(size)).toEqual(["image/jpeg", "image/png", "image/jpeg"]);
      expect(Buffer.from(frames[0] ?? []).equals(jpeg(1))).toBe(true);
      expect(reader.broken).toBe(false);
    }
  });

  it("drop frames over the limit, and give up on a stream without boundaries", () => {
    const reader = new FrameReader("b");
    expect(reader.push(Buffer.concat([part("b", "image/jpeg", jpeg(3, MAX_FRAME_BYTES)), Buffer.from("--b")]))).toEqual([]);
    expect(reader.broken).toBe(false);
    const endless = new FrameReader("b");
    endless.push(Buffer.alloc(2 * MAX_FRAME_BYTES + 1, 0x41));
    expect(endless.broken).toBe(true);
  });

  it("frame images back up with Calomir's own boundary and their real type", () => {
    const sent = framePart(png).toString("latin1");
    expect(sent.startsWith(`--${MEDIA_BOUNDARY}\r\nContent-Type: image/png\r\nContent-Length: ${String(png.length)}\r\n\r\n`)).toBe(true);
    const back = new FrameReader(MEDIA_BOUNDARY).push(Buffer.concat([framePart(jpeg(4)), framePart(png), Buffer.from(`--${MEDIA_BOUNDARY}`)]));
    expect(back.map((frame) => frameType(frame))).toEqual(["image/jpeg", "image/png"]);
  });
});
