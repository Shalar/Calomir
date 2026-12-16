/**
 * Purpose: Reading a camera's MJPEG stream (multipart/x-mixed-replace) frame by frame, keeping only real images.
 * Responsibilities: Split the stream's bytes at its boundary into parts, take each part's body, and keep it only when
 *                   its bytes are a JPEG or PNG (never what its headers claim) and it's at most MAX_FRAME_BYTES; and
 *                   frame images back up as the multipart stream Calomir sends, with its own boundary.
 * Public APIs: FrameReader, boundaryOf, frameType, framePart, MEDIA_BOUNDARY, MAX_FRAME_BYTES
 * Dependencies: none
 * Notes: Nothing but checked images ever leaves: a part that isn't one, or is too big, is dropped, and a stream that
 *        runs on without a boundary for longer than two frames' worth is given up on (the reader says so).
 */

export const MAX_FRAME_BYTES = 1024 * 1024;
/** The boundary of the streams Calomir sends: fixed, since every part it sends is an image it checked. */
export const MEDIA_BOUNDARY = "calomirframe";

/** A multipart stream's boundary, from its Content-Type; undefined when it isn't one. */
export function boundaryOf(contentType: string | null): string | undefined {
  if (contentType === null || !/^multipart\/x-mixed-replace\b/i.test(contentType.trim())) {
    return undefined;
  }
  const match = /boundary="?([^";]{1,70})"?/i.exec(contentType);
  return match?.[1]?.replace(/^--/, "");
}

/** What an image's bytes say it is: a JPEG, a PNG, or neither. */
export function frameType(bytes: Uint8Array): "image/jpeg" | "image/png" | undefined {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return "image/png";
  }
  return undefined;
}

/** One frame as a part of the stream Calomir sends. */
export function framePart(frame: Uint8Array): Buffer {
  const type = frameType(frame) ?? "image/jpeg";
  return Buffer.concat([Buffer.from(`--${MEDIA_BOUNDARY}\r\nContent-Type: ${type}\r\nContent-Length: ${String(frame.length)}\r\n\r\n`), frame, Buffer.from("\r\n")]);
}

/** Reads a multipart stream as it arrives: push() its chunks, get back the images completed by each. */
export class FrameReader {
  private buffer: Buffer = Buffer.alloc(0);
  private readonly delimiter: Buffer;
  /** True once the stream ran too long without a boundary: it's no camera stream we can read. */
  public broken = false;

  public constructor(boundary: string) {
    this.delimiter = Buffer.from(`--${boundary}`);
  }

  public push(chunk: Uint8Array): Uint8Array[] {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const frames: Uint8Array[] = [];
    let start = this.buffer.indexOf(this.delimiter);
    while (start >= 0) {
      const next = this.buffer.indexOf(this.delimiter, start + this.delimiter.length);
      if (next < 0) {
        break;
      }
      const image = FrameReader.body(this.buffer.subarray(start + this.delimiter.length, next));
      if (image !== undefined) {
        frames.push(image);
      }
      this.buffer = this.buffer.subarray(next);
      start = 0;
    }
    if (this.buffer.length > 2 * MAX_FRAME_BYTES) {
      // A part far larger than any frame we'd keep, or no boundary at all: drop what we have.
      this.broken = start < 0;
      this.buffer = Buffer.alloc(0);
    }
    return frames;
  }

  /** A part's body, if it's an image we keep: headers end at the first blank line, the body before the next "\r\n--". */
  private static body(part: Buffer): Uint8Array | undefined {
    const headersEnd = part.indexOf("\r\n\r\n");
    if (headersEnd < 0) {
      return undefined;
    }
    let body = part.subarray(headersEnd + 4);
    if (body.length >= 2 && body[body.length - 2] === 0x0d && body[body.length - 1] === 0x0a) {
      body = body.subarray(0, body.length - 2);
    }
    return body.length <= MAX_FRAME_BYTES && frameType(body) !== undefined ? Uint8Array.from(body) : undefined;
  }
}
