// The Cursor of calibre_list_figures (GLOSSARY: Cursor): an opaque token for the next page of the Figures of one
// Format, bound to the Library, Book, Format, start, end and Text fingerprint. The fingerprint, unlike the length the
// read Cursor has, also refuses a replaced file whose text is as long: the list would shift without a word.
// Unsigned by choice: a checksum catches edited and hand-made tokens. The token format is the kernel's (#389).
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
import type { JsonObject, JsonValue } from "../kernel/json.js";
import type { Result } from "../kernel/result.js";

/** The part of the Book text a list is narrowed to, `[start, end)`; a bound left out does not narrow. */
export interface FigureRange {
  start?: number | undefined;
  end?: number | undefined;
}

/** Where the next page of one list of Figures starts, and which list it belongs to. */
export interface FigurePosition {
  libraryId: string;
  bookId: number;
  /** Lower case. */
  format: string;
  range: FigureRange;
  /** Of the Book text the list was made with. */
  textFingerprint: string;
  /** Index of the next Figure in the list, from 0. */
  next: number;
}

const checksum = ({ libraryId, bookId, format, range, textFingerprint, next }: FigurePosition): string =>
  fnv1a(JSON.stringify([libraryId, bookId, format, range.start ?? null, range.end ?? null, textFingerprint, next]));

/** The token for `position`. */
export function encodeFigureCursor(position: FigurePosition): string {
  const { libraryId: l, bookId: b, format: f, range, textFingerprint: t, next: i } = position;
  const { start: s = null, end: e = null } = range;
  return encodeCursor("calibre_list_figures", { l, b, f, s, e, t, i, c: checksum(position) });
}

/** The position a token names, or why it was refused: edited and hand-made tokens are `unreadable`. */
export function decodeFigureCursor(token: string): FigurePosition | InvalidCursor {
  return decodePosition(token, "calibre_list_figures", checkedPositionOf);
}

/**
 * What a call repeats of the list its Cursor continues: the Book, undefined while a uuid is not yet resolved
 * (#473); a Format omitted or blank, and a bound omitted = the Cursor's.
 */
export interface FigureListRepeated extends FigureRange {
  bookId: number | undefined;
  format?: string | undefined;
}

/** The position a token names, unless it was refused or the call repeats another Book, Format, start or end. */
export function continueFigureCursor(
  token: string,
  repeated: FigureListRepeated,
): Result<FigurePosition, InvalidCursor<"other_list">> {
  const repeatsOther = ({ bookId, format, range }: FigurePosition) =>
    differs(repeated.bookId, bookId) ||
    differs(givenText(repeated.format)?.toLowerCase(), format) ||
    differs(repeated.start, range.start) ||
    differs(repeated.end, range.end);
  return continuePosition(decodeFigureCursor(token), repeatsOther, "other_list");
}

/** The token for the page after `shown` Figures from `position`, or null after the last of `total`. */
export function nextFigureCursor(position: FigurePosition, shown: number, total: number): string | null {
  const next = nextOffset(position.next, shown, total);
  return next === null ? null : encodeFigureCursor({ ...position, next });
}

/** The position the fields name, when their checksum is the one issued with them. */
function checkedPositionOf(fields: JsonObject): FigurePosition | undefined {
  const position = positionOf(fields);
  return position && fields["c"] === checksum(position) ? position : undefined;
}

const isBound = (value: JsonValue | undefined): value is number | null => value === null || isCount(value);

function positionOf({ l, b, f, s, e, t, i }: JsonObject): FigurePosition | undefined {
  if (typeof l !== "string" || typeof f !== "string" || typeof t !== "string") return undefined;
  if (!isCount(b) || !isCount(i) || !isBound(s) || !isBound(e)) return undefined;
  const range = { ...(s !== null && { start: s }), ...(e !== null && { end: e }) };
  return { libraryId: l, bookId: b, format: f, range, textFingerprint: t, next: i };
}
