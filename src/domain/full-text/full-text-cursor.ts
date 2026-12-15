// The Cursor of calibre_search_full_text (GLOSSARY: Cursor, #447): an opaque token for the next page of
// one full-text search, bound to its Library, query and `within`, and carrying the `total` of the page
// it came from, so a changed match list is noticed. Unsigned by choice, as the other Cursors are.
import type { InvalidCursor } from "../kernel/cursor.js";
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
  throw new Error(`not implemented: encodeFullTextCursor(${position.libraryId})`);
}

/** The position a token names, or why it was refused. */
export function decodeFullTextCursor(token: string): FullTextPosition | InvalidCursor {
  throw new Error(`not implemented: decodeFullTextCursor(${token})`);
}

/** The position a token names, unless it was refused or the call repeats another query or `within`. */
export function continueFullTextCursor(
  token: string,
  repeated: FullTextRepeated,
): Result<FullTextPosition, InvalidCursor<"other_search">> {
  throw new Error(`not implemented: continueFullTextCursor(${token}, ${repeated.query ?? ""})`);
}

/** The token for the page after `shown` Books from `position`, or null after the last page; `total` is this page's. */
export function nextFullTextCursor(position: FullTextPosition, shown: number, total: number): string | null {
  throw new Error(`not implemented: nextFullTextCursor(${position.offset}, ${shown}, ${total})`);
}
