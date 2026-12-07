// The Cursor of a search (GLOSSARY: Cursor, Handle): an opaque token that names where the next
// page of one search starts, bound to its Library, expression and sort. It carries everything needed
// to continue, so no server-side state is kept. Its `s` is the Sort in its parsed form (#392): `title`
// and `newest` mean what they did, so a Cursor from before #392 still continues. Unsigned by choice: a forged offset only pages the
// same search, which the caller could ask for anyway. The token format is the kernel's (#389); whether
// a call continues the search, and the next page's token, are decided here (#390).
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
import type { BookSort } from "./search.js";
import { parseSort } from "./sort.js";

/** Where a page of a search starts. */
export interface SearchPosition {
  libraryId: string;
  query: string;
  offset: number;
  sort: BookSort;
}

export function encodeSearchCursor(position: SearchPosition): string {
  const { libraryId: l, query: q, offset: o, sort: s } = position;
  return encodeCursor("calibre_find_books", { l, q, o, s });
}

/** The position a token names, or why it was refused. */
export function decodeSearchCursor(token: string): SearchPosition | InvalidCursor {
  return decodePosition(token, "calibre_find_books", positionOf);
}

/** What a call repeats of the search its Cursor continues; omitted or blank query = the Cursor's. */
export interface SearchRepeated {
  query?: string | undefined;
  /** In its parsed form, so spaces around a Field repeat the same Sort. */
  sort?: BookSort | undefined;
}

/** The position a token names, unless it was refused or the call repeats another query or sort. */
export function continueSearchCursor(
  token: string,
  repeated: SearchRepeated,
): Result<SearchPosition, InvalidCursor<"other_search">> {
  // A page in another order would repeat or skip Books of the list the Cursor continues.
  const repeatsOther = (position: SearchPosition) =>
    differs(givenText(repeated.query), position.query) || differs(repeated.sort, position.sort);
  return continuePosition(decodeSearchCursor(token), repeatsOther, "other_search");
}

/** The token for the page after `shown` Books from `position`, or null after the last page. */
export function nextSearchCursor(position: SearchPosition, shown: number, total: number): string | null {
  const offset = nextOffset(position.offset, shown, total);
  return offset === null ? null : encodeSearchCursor({ ...position, offset });
}

/** A Sort in the parsed form a Cursor is issued with; any other text is not one this server issued. */
function isSort(value: unknown): value is BookSort {
  if (typeof value !== "string") return false;
  const parsed = parseSort(value);
  return parsed.ok && parsed.value === value;
}

function positionOf({ l, q, o, s }: JsonObject): SearchPosition | undefined {
  if (typeof l !== "string" || typeof q !== "string" || !isCount(o) || !isSort(s)) return undefined;
  return { libraryId: l, query: q, offset: o, sort: s };
}
