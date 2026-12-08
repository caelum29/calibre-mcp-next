// The Cursor of calibre_search_in_book (GLOSSARY: Cursor, #148): an opaque token for the next page
// of one search inside one Book text. Like the read Cursor it is bound to the Library, Book,
// Format and the text's length, and also to the query and its mode, so it cannot page another
// search, and a re-converted Book is refused instead of paged from shifted matches. Unsigned by
// choice: a checksum catches edited and hand-made tokens. The token format is the kernel's (#389);
// whether a call continues the search, and the next page's token, are decided here (#390).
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
import { PASSAGE_MODES, type PassageMode } from "./passages.js";

/** Where the next page of one search inside a Book text starts, and which search it belongs to. */
export interface PassagePosition {
  libraryId: string;
  bookId: number;
  /** Lower case, as BookTextSource names it. */
  format: string;
  mode: PassageMode;
  query: string;
  /** Length of the Book text the matches were found in. */
  textLength: number;
  /** Index of the next Passage among all matches, from 0. */
  next: number;
}

const checksum = (p: PassagePosition): string =>
  fnv1a(JSON.stringify([p.libraryId, p.bookId, p.format, p.mode, p.query, p.textLength, p.next]));

/** The token for `position`. */
export function encodePassageCursor(position: PassagePosition): string {
  const { libraryId: l, bookId: b, format: f, mode: m, query: q, textLength: n, next: i } = position;
  return encodeCursor("calibre_search_in_book", { l, b, f, m, q, n, i, c: checksum(position) });
}

/** The position a token names, or why it was refused: edited and hand-made tokens are `unreadable`. */
export function decodePassageCursor(token: string): PassagePosition | InvalidCursor {
  return decodePosition(token, "calibre_search_in_book", checkedPositionOf);
}

/**
 * What a call repeats of the search its Cursor continues: the Book, undefined while a uuid is not yet
 * resolved (#473); a Format or query omitted or blank, and a mode omitted = the Cursor's.
 */
export interface PassageRepeated {
  bookId: number | undefined;
  format?: string | undefined;
  query?: string | undefined;
  mode?: PassageMode | undefined;
}

/** The position a token names, unless it was refused or the call repeats another Book, Format, query or mode. */
export function continuePassageCursor(
  token: string,
  repeated: PassageRepeated,
): Result<PassagePosition, InvalidCursor<"other_search">> {
  // Formats are named in any case (EPUB, epub); the Cursor holds BookTextSource's lower case.
  const repeatsOther = (position: PassagePosition) =>
    differs(repeated.bookId, position.bookId) ||
    differs(givenText(repeated.format)?.toLowerCase(), position.format) ||
    differs(givenText(repeated.query), position.query) ||
    differs(repeated.mode, position.mode);
  return continuePosition(decodePassageCursor(token), repeatsOther, "other_search");
}

/** The token for the page after `shown` Passages from `position`, or null after the last match. */
export function nextPassageCursor(position: PassagePosition, shown: number, total: number): string | null {
  const next = nextOffset(position.next, shown, total);
  return next === null ? null : encodePassageCursor({ ...position, next });
}

const isMode = (value: unknown): value is PassageMode => PASSAGE_MODES.some((mode) => mode === value);

/** The position the fields name, when their checksum is the one issued with them. */
function checkedPositionOf(fields: JsonObject): PassagePosition | undefined {
  const position = positionOf(fields);
  return position && fields["c"] === checksum(position) ? position : undefined;
}

function positionOf({ l, b, f, m, q, n, i }: JsonObject): PassagePosition | undefined {
  if (typeof l !== "string" || typeof f !== "string" || f === "" || typeof q !== "string" || !isMode(m)) {
    return undefined;
  }
  // Matches do not overlap and are never empty, so there are no more of them than characters.
  if (!isCount(b) || !isCount(n) || !isCount(i) || i > n) return undefined;
  return { libraryId: l, bookId: b, format: f, mode: m, query: q, textLength: n, next: i };
}
