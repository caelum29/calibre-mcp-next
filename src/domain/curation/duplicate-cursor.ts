// The Cursor of a calibre_find_duplicates run (GLOSSARY: Cursor): bound to its Library and its
// selection (query or book_ids), it continues after the lowest Book id of the last group shown, so a
// group merged between calls shifts nothing; reused with other arguments it is refused, never
// restarted (Spec #483). The token format is the kernel's (#389). Pure.
import {
  continuePosition,
  decodePosition,
  describeOtherToolCursor,
  differs,
  encodeCursor,
  givenText,
  isCount,
  type InvalidCursor,
} from "../kernel/cursor.js";
import type { JsonObject } from "../kernel/json.js";
import type { Result } from "../kernel/result.js";
import { distinctIds } from "./check-cursor.js";

/** Where a page of a run starts. */
export interface DuplicatePosition {
  libraryId: string;
  /** The run's Calibre query; "" when it was not a query. */
  query: string;
  /** The run's book_ids, ascending, without repeats; empty when it was not book_ids. */
  bookIds: number[];
  /** The page holds the groups whose lowest Book id is above this one; 0 on the first page. */
  after: number;
}

/** What a call repeats of the run its Cursor continues; omitted, blank or empty = the Cursor's. */
export interface DuplicateRepeated {
  query?: string | undefined;
  bookIds?: readonly number[] | undefined;
}

const KIND = "calibre_find_duplicates";

/** The token of a run's position. */
export function encodeDuplicateCursor({ libraryId: l, query: q, bookIds: b, after: a }: DuplicatePosition): string {
  return encodeCursor(KIND, { l, q, b, a });
}

function positionOf({ l, q, b, a }: JsonObject): DuplicatePosition | undefined {
  if (typeof l !== "string" || typeof q !== "string" || !isCount(a)) return undefined;
  if (!Array.isArray(b) || !b.every(isCount)) return undefined;
  return { libraryId: l, query: q, bookIds: b, after: a };
}

/** The position a token names, or why it was refused. */
export function decodeDuplicateCursor(token: string): DuplicatePosition | InvalidCursor {
  return decodePosition(token, KIND, positionOf);
}

/** The position a token names, unless it was refused or the call repeats another selection. */
export function continueDuplicateCursor(
  token: string,
  repeated: DuplicateRepeated,
): Result<DuplicatePosition, InvalidCursor<"other_run">> {
  const query = givenText(repeated.query);
  const bookIds = repeated.bookIds?.length ? distinctIds(repeated.bookIds).join(",") : undefined;
  // Another selection is another list of groups: its positions would repeat or skip groups.
  const repeatsOther = (position: DuplicatePosition) =>
    differs(query, position.query) || differs(bookIds, position.bookIds.join(","));
  return continuePosition(decodeDuplicateCursor(token), repeatsOther, "other_run");
}

/** What the model reads when calibre_find_duplicates refused a cursor: why, and how to go on. */
export function describeInvalidDuplicateCursor(error: InvalidCursor<"other_run">): string {
  switch (error.reason) {
    case "unreadable":
      return "This cursor was not issued by this server, or by an older version of it. Pass the cursor exactly as the last result gave it, or call calibre_find_duplicates again without one.";
    case "other_run":
      return "This cursor continues a different run (another query, book_ids or library_id). Pass only the cursor, or the same arguments it came from, or call calibre_find_duplicates again without one.";
    case "other_tool":
      return describeOtherToolCursor(error.tool, KIND);
  }
}
