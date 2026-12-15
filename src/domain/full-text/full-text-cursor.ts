// The Cursor of calibre_search_full_text (GLOSSARY: Cursor, #447): an opaque token for the next page of
// one full-text search, bound to its Library, query and `within`, and carrying the `total` of the page
// it came from, so a changed match list is noticed. Unsigned by choice, as the other Cursors are: a
// forged offset only pages a search the caller could run anyway. The token format is the kernel's (#389).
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

/** Where the next page of one full-text search starts, and which search it belongs to. */
export interface FullTextPosition {
  libraryId: string;
  query: string;
  /** The Search expression as the call wrote it; absent when the search had none. */
  within?: string | undefined;
  /** How many Books matched on the page the Cursor came from. */
  total: number;
  offset: number;
}

/** What a call repeats of the search its Cursor continues; omitted or blank = the Cursor's. */
export interface FullTextRepeated {
  query?: string | undefined;
  within?: string | undefined;
}

/** The token for `position`. */
export function encodeFullTextCursor(position: FullTextPosition): string {
  const { libraryId: l, query: q, within: w, total: t, offset: o } = position;
  return encodeCursor("calibre_search_full_text", { l, q, ...(w !== undefined && { w }), t, o });
}

/** The position a token names, or why it was refused. */
export function decodeFullTextCursor(token: string): FullTextPosition | InvalidCursor {
  return decodePosition(token, "calibre_search_full_text", positionOf);
}

/** The position a token names, unless it was refused or the call repeats another query or `within`. */
export function continueFullTextCursor(
  token: string,
  repeated: FullTextRepeated,
): Result<FullTextPosition, InvalidCursor<"other_search">> {
  const repeatsOther = (position: FullTextPosition) =>
    differs(givenText(repeated.query), position.query) || differs(givenText(repeated.within), position.within);
  return continuePosition(decodeFullTextCursor(token), repeatsOther, "other_search");
}

/** The token for the page after `shown` Books from `position`, or null after the last page; `total` is this page's. */
export function nextFullTextCursor(position: FullTextPosition, shown: number, total: number): string | null {
  const offset = nextOffset(position.offset, shown, total);
  return offset === null ? null : encodeFullTextCursor({ ...position, total, offset });
}

function positionOf({ l, q, w, t, o }: JsonObject): FullTextPosition | undefined {
  if (typeof l !== "string" || typeof q !== "string" || !isCount(t) || !isCount(o)) return undefined;
  if (w === undefined) return { libraryId: l, query: q, total: t, offset: o };
  return typeof w === "string" ? { libraryId: l, query: q, within: w, total: t, offset: o } : undefined;
}
