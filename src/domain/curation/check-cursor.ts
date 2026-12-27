// The Cursor of a check run (GLOSSARY: Cursor): where the next page of calibre_check_metadata's issue
// list starts, bound to its Library, its selection (query or book_ids) and its checks, so a Cursor
// used with other arguments is refused, never restarted (Spec #455, Q11). The token format is the
// kernel's (#389). Pure.
import {
  continuePosition,
  decodePosition,
  describeOtherToolCursor,
  differs,
  encodeCursor,
  givenText,
  isCount,
  nextOffset,
  type InvalidCursor,
} from "../kernel/cursor.js";
import type { JsonObject, JsonValue } from "../kernel/json.js";
import type { Result } from "../kernel/result.js";
import { checksOf, NAMED_CHECKS, type MetadataCheck } from "./metadata-check.js";

/** Where a page of a check run starts. */
export interface CheckPosition {
  libraryId: string;
  /** The run's Calibre query; "" when it was not a query. */
  query: string;
  /** The run's book_ids, ascending, without repeats; empty when it was not book_ids. */
  bookIds: number[];
  /** The run's checks, in NAMED_CHECKS order. */
  checks: MetadataCheck[];
  offset: number;
  /** How far no_text has come; absent until its first batch. */
  text?: TextPosition;
}

/** Where the no_text check of a run stands (#459): its last Book checked and what it found so far. */
export interface TextPosition {
  /** The id of the last Book checked. */
  after: number;
  /** Books without text, so far. */
  noText: number;
  /** Books it could not tell, so far. */
  unknown: number;
}

/** What a call repeats of the run its Cursor continues; omitted, blank or empty = the Cursor's. */
export interface CheckRepeated {
  query?: string | undefined;
  bookIds?: readonly number[] | undefined;
  checks?: readonly MetadataCheck[] | undefined;
}

/** book_ids as a run holds them: ascending, without repeats. */
export const distinctIds = (ids: readonly number[]): number[] => [...new Set(ids)].toSorted((a, b) => a - b);

/** The token of a check run's position. */
export function encodeCheckCursor(position: CheckPosition): string {
  const { libraryId: l, query: q, bookIds: b, checks: c, offset: o, text } = position;
  const t = text && { t: [text.after, text.noText, text.unknown] };
  return encodeCursor("calibre_check_metadata", { l, q, b, c, o, ...t });
}

/** The position a token names, or why it was refused. */
export function decodeCheckCursor(token: string): CheckPosition | InvalidCursor {
  return decodePosition(token, "calibre_check_metadata", positionOf);
}

/** The position a token names, unless it was refused or the call repeats another selection or checks. */
export function continueCheckCursor(
  token: string,
  repeated: CheckRepeated,
): Result<CheckPosition, InvalidCursor<"other_run">> {
  const given = {
    query: givenText(repeated.query),
    bookIds: repeated.bookIds?.length ? distinctIds(repeated.bookIds).join(",") : undefined,
    checks: repeated.checks?.length ? checksOf(repeated.checks).join(",") : undefined,
  };
  // Another selection or other checks is another issue list: its offsets would repeat or skip lines.
  const repeatsOther = (position: CheckPosition) =>
    differs(given.query, position.query) ||
    differs(given.bookIds, position.bookIds.join(",")) ||
    differs(given.checks, position.checks.join(","));
  return continuePosition(decodeCheckCursor(token), repeatsOther, "other_run");
}

/** What the model reads when calibre_check_metadata refused a cursor: why, and how to go on. */
export function describeInvalidCheckCursor(error: InvalidCursor<"other_run">): string {
  switch (error.reason) {
    case "unreadable":
      return "This cursor was not issued by this server, or by an older version of it. Pass the cursor exactly as the last result gave it, or run the checks again without one.";
    case "other_run":
      return "This cursor continues a different check run (another query, book_ids, checks or library_id). Pass only the cursor, or the same arguments it came from, or run the checks again without one.";
    case "other_tool":
      return describeOtherToolCursor(error.tool, "calibre_check_metadata");
  }
}

/** The token for the page after `shown` issues from `position`, or null after the last page. */
export function nextCheckCursor(position: CheckPosition, shown: number, total: number): string | null {
  const offset = nextOffset(position.offset, shown, total);
  return offset === null ? null : encodeCheckCursor({ ...position, offset });
}

const isCheck = (value: unknown): value is MetadataCheck => NAMED_CHECKS.some((check) => check === value);

function positionOf({ l, q, b, c, o, t }: JsonObject): CheckPosition | undefined {
  if (typeof l !== "string" || typeof q !== "string" || !isCount(o)) return undefined;
  if (!Array.isArray(b) || !b.every(isCount) || !Array.isArray(c) || !c.every(isCheck)) return undefined;
  const position = { libraryId: l, query: q, bookIds: b, checks: c, offset: o };
  if (t === undefined) return position;
  const text = textPositionOf(t);
  return text && { ...position, text };
}

function textPositionOf(value: JsonValue): TextPosition | undefined {
  if (!Array.isArray(value) || !value.every(isCount)) return undefined;
  const [after, noText, unknown] = value;
  return after === undefined || noText === undefined || unknown === undefined ? undefined : { after, noText, unknown };
}
