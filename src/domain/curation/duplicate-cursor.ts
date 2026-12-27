// The Cursor of a calibre_find_duplicates run (GLOSSARY: Cursor): bound to its Library and its
// selection (query or book_ids), it continues after the lowest Book id of the last group shown, so a
// group merged between calls shifts nothing; reused with other arguments it is refused, never
// restarted (Spec #483). The token format is the kernel's (#389). Pure.
import { distinctBookIds, isResolvedBookRef, type ResolvedBookRef } from "../book/book-ref.js";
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
import type { DuplicateGroupReport } from "./duplicate-run.js";

/** Where a page of a run starts. */
export interface DuplicatePosition {
  libraryId: string;
  /** The run's Calibre query; "" when it was not a query. */
  query: string;
  /** The run's book_ids as {@link distinctBookIds} orders them; empty when it was not book_ids. */
  bookIds: ResolvedBookRef[];
  /** The page holds the groups whose lowest Book id is above this one; 0 on the first page. */
  after: number;
}

/** What a call repeats of the run its Cursor continues; omitted, blank or empty = the Cursor's. */
export interface DuplicateRepeated {
  query?: string | undefined;
  bookIds?: readonly ResolvedBookRef[] | undefined;
}

const KIND = "calibre_find_duplicates";

/** The token of a run's position. */
export function encodeDuplicateCursor({ libraryId: l, query: q, bookIds: b, after: a }: DuplicatePosition): string {
  return encodeCursor(KIND, { l, q, b, a });
}

function positionOf({ l, q, b, a }: JsonObject): DuplicatePosition | undefined {
  if (typeof l !== "string" || typeof q !== "string" || !isCount(a)) return undefined;
  if (!Array.isArray(b) || !b.every(isResolvedBookRef)) return undefined;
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
  const bookIds = repeated.bookIds?.length ? distinctBookIds(repeated.bookIds).join(",") : undefined;
  // Another selection is another list of groups: its positions would repeat or skip groups.
  const repeatsOther = (position: DuplicatePosition) =>
    differs(query, position.query) || differs(bookIds, position.bookIds.join(","));
  return continuePosition(decodeDuplicateCursor(token), repeatsOther, "other_run");
}

/** The lowest Book id of a group: groups are ordered, and paged, by it. */
const lowestId = (group: DuplicateGroupReport): number => group.books[0]?.id ?? 0;

/** One page of groups and the token of the page after it; null after the last page. */
export interface DuplicatePage {
  page: DuplicateGroupReport[];
  nextCursor: string | null;
}

/** One page of `groups` (ordered by lowest Book id) after `position`, and the token past it when more follow. */
export function duplicatePage(
  position: DuplicatePosition,
  groups: readonly DuplicateGroupReport[],
  limit: number,
): DuplicatePage {
  const after = groups.filter((group) => lowestId(group) > position.after);
  const page = after.slice(0, limit);
  const last = page.at(-1);
  const more = last !== undefined && after.length > page.length;
  return { page, nextCursor: more ? encodeDuplicateCursor({ ...position, after: lowestId(last) }) : null };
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
