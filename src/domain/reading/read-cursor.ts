// The Cursor of calibre_read_book (GLOSSARY: Cursor): an opaque token for where the next window
// of one Book text starts. It is bound to the Library, Book and Format and to the text's length,
// so it cannot be replayed on another Book, and a Book re-converted to a different text is
// refused instead of read from a shifted offset. Not signed (no Signer port yet): a checksum
// catches edited and hand-made tokens; a forged offset could only read the same Book anyway.
// Pure: base64url over JSON.
import { fromBase64Url, toBase64Url } from "../kernel/base64url.js";
import type { JsonObject } from "../kernel/json.js";

/** Where the next window of one Book text starts, and which text it belongs to. */
export interface ReadPosition {
  libraryId: string;
  bookId: number;
  /** Lower case, as BookTextSource names it. */
  format: string;
  /** Length of the Book text the offset counts into. */
  textLength: number;
  offset: number;
}

/** Bump when the token's shape changes: older tokens are then refused, never misread. */
const VERSION = 1;

/** FNV-1a over the fields, in hex: not a secret, only a check that nobody edited the token. */
function checksum(p: ReadPosition): string {
  const text = JSON.stringify([p.libraryId, p.bookId, p.format, p.textLength, p.offset]);
  let hash = 0x81_1c_9d_c5;
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01_00_01_93) >>> 0;
  }
  return hash.toString(16);
}

/** The token for `position`. */
export function encodeReadCursor(position: ReadPosition): string {
  const { libraryId: l, bookId: b, format: f, textLength: n, offset: o } = position;
  return toBase64Url(JSON.stringify({ v: VERSION, l, b, f, n, o, c: checksum(position) }));
}

/** The position a token names, or undefined for anything this server did not issue as it is. */
export function decodeReadCursor(token: string): ReadPosition | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(token));
  } catch {
    return undefined;
  }
  const position = positionOf(parsed);
  return position && isRecord(parsed) && parsed["c"] === checksum(position) ? position : undefined;
}

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

function positionOf(value: unknown): ReadPosition | undefined {
  if (!isRecord(value) || value["v"] !== VERSION) return undefined;
  const { l, b, f, n, o } = value;
  if (typeof l !== "string" || typeof f !== "string" || f === "") return undefined;
  if (!isCount(b) || !isCount(n) || !isCount(o) || o > n) return undefined;
  return { libraryId: l, bookId: b, format: f, textLength: n, offset: o };
}
