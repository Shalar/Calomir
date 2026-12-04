/**
 * Purpose: Reads a raster image's pixel size from its header, without decoding it.
 * Responsibilities: Width and height of PNG, GIF, JPEG and WebP (lossy, lossless and extended).
 * Public APIs: rasterSize
 * Dependencies: none
 * Notes: Shared by uploaded icons and widget images, which both refuse images too large in pixels (a small file can
 *        declare a huge picture that uses up a browser's memory). Pure function; never throws.
 */

/** Width and height of a PNG, GIF, JPEG or WebP from its header; undefined if it can't be read. */
export function rasterSize(bytes: Uint8Array, mediaType: string): { width: number; height: number } | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (mediaType === "image/png") {
      return { width: view.getUint32(16), height: view.getUint32(20) };
    }
    if (mediaType === "image/gif") {
      return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
    }
    if (mediaType === "image/webp") {
      const chunk = String.fromCharCode(...bytes.subarray(12, 16));
      if (chunk === "VP8X") {
        return { width: 1 + (view.getUint32(24, true) & 0xffffff), height: 1 + (view.getUint32(27, true) & 0xffffff) };
      }
      if (chunk === "VP8L") {
        const bits = view.getUint32(21, true);
        return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
      }
      if (chunk === "VP8 ") {
        return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
      }
      return undefined;
    }
    if (mediaType === "image/jpeg") {
      let offset = 2;
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) {
          return undefined;
        }
        const marker = bytes[offset + 1] ?? 0;
        const length = view.getUint16(offset + 2);
        // Start-of-frame markers (baseline, progressive, ...) hold the size; DHT, JPG and DAC share the range.
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
        }
        offset += 2 + length;
      }
      return undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

