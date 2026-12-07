// The Cursor of calibre_read_book (GLOSSARY: Cursor): an opaque token for where the next window
// of one Book text starts. It is bound to the Library, Book and Format and to the text's length,
// so it cannot be replayed on another Book, and a Book re-converted to a different text is
// refused instead of read from a shifted offset. Unsigned by choice, though a Signer port exists:
// a checksum catches edited and hand-made tokens, and a forged offset could only read the same
// Book anyway. The token format is the kernel's (#389).
import { fnv1a } from "../kernel/checksum.js";
import { decodePosition, encodeCursor, isCount, type InvalidCursor } from "../kernel/cursor.js";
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

/** A check over the fields: not a secret, only that nobody edited the token. */
const checksum = (p: ReadPosition): string =>
  fnv1a(JSON.stringify([p.libraryId, p.bookId, p.format, p.textLength, p.offset]));

/** The token for `position`. */
export function encodeReadCursor(position: ReadPosition): string {
  const { libraryId: l, bookId: b, format: f, textLength: n, offset: o } = position;
  return encodeCursor("calibre_read_book", { l, b, f, n, o, c: checksum(position) });
}

/** The position a token names, or why it was refused: edited and hand-made tokens are `unreadable`. */
export function decodeReadCursor(token: string): ReadPosition | InvalidCursor {
  return decodePosition(token, "calibre_read_book", checkedPositionOf);
}

/** The position the fields name, when their checksum is the one issued with them. */
function checkedPositionOf(fields: JsonObject): ReadPosition | undefined {
  const position = positionOf(fields);
  return position && fields["c"] === checksum(position) ? position : undefined;
}

function positionOf({ l, b, f, n, o }: JsonObject): ReadPosition | undefined {
  if (typeof l !== "string" || typeof f !== "string" || f === "") return undefined;
  if (!isCount(b) || !isCount(n) || !isCount(o) || o > n) return undefined;
  return { libraryId: l, bookId: b, format: f, textLength: n, offset: o };
}
