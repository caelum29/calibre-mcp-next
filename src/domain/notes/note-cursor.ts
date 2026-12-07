// The Cursor of calibre_search_notes (GLOSSARY: Cursor, #181): an opaque token for the next page of one
// Note search, bound to its Library and query, so it pages that search and nothing else. Unsigned by
// choice: a forged offset only pages the same search, which the caller could ask for anyway. The token
// format is the kernel's (#389); whether a call continues the search, and the next page's token, are
// decided here (#390).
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

/** Where the next page of one Note search starts, and which search it belongs to. */
export interface NotePosition {
  libraryId: string;
  query: string;
  offset: number;
}

/** The token for `position`. */
export function encodeNoteCursor(position: NotePosition): string {
  const { libraryId: l, query: q, offset: o } = position;
  return encodeCursor("calibre_search_notes", { l, q, o });
}

/** The position a token names, or why it was refused. */
export function decodeNoteCursor(token: string): NotePosition | InvalidCursor {
  return decodePosition(token, "calibre_search_notes", positionOf);
}

/** What a call repeats of the search its Cursor continues; omitted or blank = the Cursor's. */
export interface NoteRepeated {
  query?: string | undefined;
}

/** The position a token names, unless it was refused or the call repeats another query. */
export function continueNoteCursor(
  token: string,
  repeated: NoteRepeated,
): Result<NotePosition, InvalidCursor<"other_search">> {
  const repeatsOther = (position: NotePosition) => differs(givenText(repeated.query), position.query);
  return continuePosition(decodeNoteCursor(token), repeatsOther, "other_search");
}

/** The token for the page after `shown` Notes from `position`, or null after the last page. */
export function nextNoteCursor(position: NotePosition, shown: number, total: number): string | null {
  const offset = nextOffset(position.offset, shown, total);
  return offset === null ? null : encodeNoteCursor({ ...position, offset });
}

function positionOf({ l, q, o }: JsonObject): NotePosition | undefined {
  if (typeof l !== "string" || typeof q !== "string" || !isCount(o)) return undefined;
  return { libraryId: l, query: q, offset: o };
}
