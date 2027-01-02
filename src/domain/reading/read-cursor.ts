// The Cursor of calibre_read_book (GLOSSARY: Cursor): an opaque token for where the next window
// of one Book text starts. It is bound to the Library, Book and Format and to the text's length,
// so it cannot be replayed on another Book, and a Book re-converted to a different text is
// refused instead of read from a shifted offset. Unsigned by choice, though a Signer port exists:
// a checksum catches edited and hand-made tokens, and a forged offset could only read the same
// Book anyway. A read up to an offset carries it here, so the next call passes the Cursor alone.
// The token format is the kernel's (#389); whether a call continues the text, and the next
// window's token, are decided here (#390).
import { fnv1a } from "../kernel/checksum.js";
import {
  continuePosition,
  decodePosition,
  differs,
  encodeCursor,
  givenText,
  isCount,
  nextOffset,
  type InvalidCursor,
} from "../kernel/cursor.js";
import type { JsonObject } from "../kernel/json.js";
import type { Result } from "../kernel/result.js";

/** Where the next window of one Book text starts, and which text it belongs to. */
export interface ReadPosition {
  libraryId: string;
  bookId: number;
  /** Lower case, as BookTextSource names it. */
  format: string;
  /** Length of the Book text the offset counts into. */
  textLength: number;
  offset: number;
  /** Where a read up to an offset stops; absent for one that reads on to the end of the text. */
  until?: number | undefined;
}

/** A check over the fields: not a secret, only that nobody edited the token. */
const checksum = (p: ReadPosition): string => {
  // without an until the checksum is the one of the Cursors issued before there was one (#974)
  const until = p.until === undefined ? [] : [p.until];
  return fnv1a(JSON.stringify([p.libraryId, p.bookId, p.format, p.textLength, p.offset, ...until]));
};

/** The token for `position`. */
export function encodeReadCursor(position: ReadPosition): string {
  const { libraryId: l, bookId: b, format: f, textLength: n, offset: o, until: u } = position;
  const stop: JsonObject = u === undefined ? {} : { u };
  return encodeCursor("calibre_read_book", { l, b, f, n, o, ...stop, c: checksum(position) });
}

/** The position a token names, or why it was refused: edited and hand-made tokens are `unreadable`. */
export function decodeReadCursor(token: string): ReadPosition | InvalidCursor {
  return decodePosition(token, "calibre_read_book", checkedPositionOf);
}

/**
 * What a call repeats of the text its Cursor continues: the Book, undefined while a uuid is not yet
 * resolved (#473); a Format omitted or blank = the Cursor's.
 */
export interface ReadRepeated {
  bookId: number | undefined;
  format?: string | undefined;
}

/** The position a token names, unless it was refused or the call names another Book or Format. */
export function continueReadCursor(
  token: string,
  repeated: ReadRepeated,
): Result<ReadPosition, InvalidCursor<"other_book">> {
  // Formats are named in any case (EPUB, epub); the Cursor holds BookTextSource's lower case.
  const repeatsOther = (position: ReadPosition) =>
    differs(repeated.bookId, position.bookId) || differs(givenText(repeated.format)?.toLowerCase(), position.format);
  return continuePosition(decodeReadCursor(token), repeatsOther, "other_book");
}

/**
 * The token for the window after `shown` characters from `position`, or null where the read ends: its
 * until, else the end of the text.
 */
export function nextReadCursor(position: ReadPosition, shown: number, total: number): string | null {
  const offset = nextOffset(position.offset, shown, position.until ?? total);
  return offset === null ? null : encodeReadCursor({ ...position, offset });
}

/** The position the fields name, when their checksum is the one issued with them. */
function checkedPositionOf(fields: JsonObject): ReadPosition | undefined {
  const position = positionOf(fields);
  return position && fields["c"] === checksum(position) ? position : undefined;
}

function positionOf({ l, b, f, n, o, u }: JsonObject): ReadPosition | undefined {
  if (typeof l !== "string" || typeof f !== "string" || f === "") return undefined;
  if (!isCount(b) || !isCount(n) || !isCount(o) || o > n) return undefined;
  const position: ReadPosition = { libraryId: l, bookId: b, format: f, textLength: n, offset: o };
  if (u === undefined) return position;
  return isCount(u) && u >= o && u <= n ? { ...position, until: u } : undefined;
}
