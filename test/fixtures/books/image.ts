// Tiny deterministic images for fixture books. The PNG is built with zlib, so no image library is
// needed and the same input gives the same bytes.
import { crc32, deflateSync } from "node:zlib";

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

type Pixel = (x: number, y: number) => [red: number, green: number, blue: number];

/** An RGB PNG of this size, each pixel as `pixel` gives it. */
export function pngOf([width, height]: readonly [number, number], pixel: Pixel): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB, deflate, no filter, no interlace
  const rows = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 3);
    for (let x = 0; x < width; x++) rows.set(pixel(x, y), row + 1 + x * 3);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A `size` by `size` RGB gradient PNG. `seed` shifts the colours, so two pages differ. */
export const pngImage = (size = 64, seed = 0): Buffer =>
  pngOf([size, size], (x, y) => [(x * 4 + seed) % 256, (y * 4 + seed * 7) % 256, (x + y + seed * 13) % 256]);
