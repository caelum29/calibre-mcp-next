// The Cursor of a search (GLOSSARY: Cursor, Handle): an opaque token that names where the next
// page of one search starts, bound to its Library, expression, sort and include. It carries everything
// needed to continue, so no server-side state is kept. Its `s` is the Sort in its parsed form (#392): `title`
// and `newest` mean what they did, so a Cursor from before #392 still continues. Its `i` is the include
// in its parsed form, left out when the page shows no Fields (#677). Unsigned by choice:
// a forged offset only pages the same search, which the caller could ask for anyway. The token format is the kernel's (#389); whether
// a call continues the search, and the next page's token, are decided here (#390).
import {
  continuePosition,
  decodePosition,
  differs,
  encodeCursor,
  givenText,
  isCount,
  isInvalidCursor,
  nextOffset,
  type InvalidCursor,
} from "../kernel/cursor.js";
import type { JsonObject } from "../kernel/json.js";
import { err, type Result } from "../kernel/result.js";
import { isCommentsChars } from "./comments-chars.js";
import { COMMENTS_FIELD, DEFAULT_COMMENTS_CHARS } from "./comments-excerpt.js";
import { includedNames, parseInclude, type BookInclude } from "./include.js";
import type { BookSort } from "./search.js";
import { parseSort } from "./sort.js";

/** Where a page of a search starts. */
export interface SearchPosition {
  libraryId: string;
  query: string;
  offset: number;
  sort: BookSort;
  /** The Fields each Book line shows; absent when none. */
  include?: BookInclude;
  /** How much of each Book's Comments a page shows; absent for the default. */
  commentsChars?: number;
}

export function encodeSearchCursor(position: SearchPosition): string {
  const { libraryId: l, query: q, offset: o, sort: s, include: i, commentsChars: c } = position;
  return encodeCursor("calibre_find_books", {
    l,
    q,
    o,
    s,
    ...(i !== undefined && { i }),
    ...(c !== undefined && { c }),
  });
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
  /** In its parsed form, so case and spaces repeat the same include; empty names no Field. */
  include?: BookInclude | undefined;
  commentsChars?: number | undefined;
}

type Differs = "alone" | "with_others";

/** Why a Cursor does not continue the call; `include` and `commentsChars` say the call repeats another of them, alone or with the rest. */
export type OtherSearch = InvalidCursor<"other_search"> & { include?: Differs; commentsChars?: Differs };

/** The position a token names, unless it was refused or the call repeats another query, sort or include. */
export function continueSearchCursor(token: string, repeated: SearchRepeated): Result<SearchPosition, OtherSearch> {
  const decoded = decodeSearchCursor(token);
  // Page 2 shows the Fields page 1 showed (ADR-0050); a Cursor without any holds the empty include.
  const otherInclude = !isInvalidCursor(decoded) && differs(repeated.include, decoded.include ?? "");
  // A page in another order would repeat or skip Books of the list the Cursor continues.
  const repeatsOther = (position: SearchPosition) =>
    differs(givenText(repeated.query), position.query) || differs(repeated.sort, position.sort);
  const continued = continuePosition(decoded, repeatsOther, "other_search");
  const refused = { code: "invalid_cursor", reason: "other_search" } as const;
  if (!isInvalidCursor(decoded) && repeatsOtherLength(repeated.commentsChars, decoded)) {
    return err({ ...refused, commentsChars: continued.ok && !otherInclude ? "alone" : "with_others" });
  }
  if (!otherInclude) return continued;
  return err({ ...refused, include: continued.ok ? "alone" : "with_others" });
}

const showsComments = (include: BookInclude | undefined): boolean => includedNames(include).includes(COMMENTS_FIELD);

// Only a Cursor that shows Comments has a length to differ from; a length beside any other is refused
// as one without comments, and one out of range as out of range.
function repeatsOtherLength(repeated: number | undefined, position: SearchPosition): boolean {
  if (!isCommentsChars(repeated) || !showsComments(position.include)) return false;
  return repeated !== (position.commentsChars ?? DEFAULT_COMMENTS_CHARS);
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

/** An include in the parsed form a Cursor is issued with, which is never empty. */
function isInclude(value: unknown): value is BookInclude {
  if (typeof value !== "string") return false;
  const parsed = parseInclude(value);
  return parsed.ok && parsed.value !== "" && parsed.value === value;
}

function positionOf({ l, q, o, s, i, c }: JsonObject): SearchPosition | undefined {
  if (typeof l !== "string" || typeof q !== "string" || !isCount(o) || !isSort(s)) return undefined;
  const position = { libraryId: l, query: q, offset: o, sort: s };
  if (i === undefined) return c === undefined ? position : undefined;
  if (!isInclude(i)) return undefined;
  if (c === undefined) return { ...position, include: i };
  // The default is never stored, nor a length beside an include that shows no Comments.
  if (!isCommentsChars(c) || c === DEFAULT_COMMENTS_CHARS || !showsComments(i)) return undefined;
  return { ...position, include: i, commentsChars: c };
}
