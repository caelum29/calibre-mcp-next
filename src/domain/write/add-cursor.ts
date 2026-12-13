// The Cursor of a Folder import (GLOSSARY: Cursor, ADR-0047, #572): the next page of calibre_add_books,
// bound to its Library, the folder's real path and allow_duplicate, with the run's totals, unconfirmed
// paths and, for a folder over the limit, the human's signed Confirmation (#574), so a later call needs nothing else. Unsigned, as every Cursor: the folder is checked against the
// Add roots on every call. The token format is the kernel's (#389). Pure.
import {
  decodePosition,
  describeOtherToolCursor,
  differs,
  encodeCursor,
  isCount,
  type InvalidCursor,
} from "../kernel/cursor.js";
import type { JsonObject, JsonValue } from "../kernel/json.js";

/** What the pages of a run did so far, per outcome, and how many added files were no_text. */
export interface RunTotals {
  added: number;
  duplicate: number;
  refused: number;
  unconfirmed: number;
  noText: number;
  /** Absent while no file was a same_file. */
  sameFile?: number;
}

/** Where the next page of a Folder import starts, and what its run did so far. */
export interface AddPosition {
  libraryId: string;
  /** The folder's real path. */
  folder: string;
  /** The last relative path done. */
  after: string;
  totals: RunTotals;
  /** The relative paths of the files whose upload got no answer. */
  unconfirmed: string[];
  allowDuplicate: boolean;
  /** The signed Confirmation of a folder over the limit; absent for a folder that asked nothing. */
  confirmation?: string;
}

/** Why a Cursor of calibre_add_books was refused, beyond the kernel's reasons. */
export type AddCursorReason = "other_library" | "other_folder" | "other_options";

/** The token of a position. */
export function encodeAddCursor(position: AddPosition): string {
  const { libraryId: l, folder: f, after: a, totals, unconfirmed: u, allowDuplicate: d, confirmation: c } = position;
  const { added, duplicate, refused, unconfirmed, noText, sameFile = 0 } = totals;
  const t = [added, duplicate, refused, unconfirmed, noText, sameFile];
  return encodeCursor("calibre_add_books", { l, f, a, t, u, d, ...(c !== undefined && { c }) });
}

/** The position a token names, or why it was refused. */
export function decodeAddCursor(token: string): AddPosition | InvalidCursor {
  return decodePosition(token, "calibre_add_books", positionOf);
}

/** What a call names beside its Cursor: the real folder, the resolved Library, allow_duplicate; omitted = the Cursor's. */
export interface AddRepeated {
  folder?: string;
  libraryId?: string;
  allowDuplicate?: boolean | undefined;
}

/** The refusal of a call that names another run than its Cursor continues, or undefined. */
export function refuseOtherRun(
  position: AddPosition,
  repeated: AddRepeated,
): InvalidCursor<AddCursorReason> | undefined {
  if (differs(repeated.folder, position.folder)) return { code: "invalid_cursor", reason: "other_folder" };
  if (differs(repeated.libraryId, position.libraryId)) return { code: "invalid_cursor", reason: "other_library" };
  if (differs(repeated.allowDuplicate, position.allowDuplicate)) {
    return { code: "invalid_cursor", reason: "other_options" };
  }
  return undefined;
}

/** What the model reads when calibre_add_books refused a cursor: why, and how to go on. */
export function describeInvalidAddCursor(error: InvalidCursor<AddCursorReason>): string {
  switch (error.reason) {
    case "unreadable":
      return "This cursor was not issued by this server, or by an older version of it. Pass next_cursor exactly as the last result gave it, or call again with folder and no cursor: without allow_duplicate, files already added come back as duplicate.";
    case "other_library":
      return "This cursor continues a Folder import into another Library. Pass only the cursor, or the library_id it came from.";
    case "other_folder":
      return "This cursor continues another folder. Pass only the cursor, or the folder it came from; to start this folder, call without a cursor.";
    case "other_options":
      return "This cursor continues a Folder import with another allow_duplicate. Pass only the cursor; to change allow_duplicate, call again with folder and no cursor.";
    case "other_tool":
      return describeOtherToolCursor(error.tool, "calibre_add_books");
  }
}

const isString = (value: JsonValue | undefined): value is string => typeof value === "string";

/** The totals as the token holds them, in the order of {@link encodeAddCursor}. */
function totalsOf(value: JsonValue | undefined): RunTotals | undefined {
  if (!Array.isArray(value) || value.length !== 6 || !value.every(isCount)) return undefined;
  // the length is checked, so no default is ever used
  const [added = 0, duplicate = 0, refused = 0, unconfirmed = 0, noText = 0, sameFile = 0] = value;
  return { added, duplicate, refused, unconfirmed, noText, ...(sameFile > 0 && { sameFile }) };
}

function positionOf({ l, f, a, t, u, d, c }: JsonObject): AddPosition | undefined {
  if (!isString(l) || !isString(f) || !isString(a) || typeof d !== "boolean") return undefined;
  const totals = totalsOf(t);
  if (!totals || !Array.isArray(u) || !u.every(isString)) return undefined;
  // a Cursor with a Confirmation of another type is no Cursor this server wrote
  if (c !== undefined && !isString(c)) return undefined;
  const position = { libraryId: l, folder: f, after: a, totals, unconfirmed: u, allowDuplicate: d };
  return c === undefined ? position : { ...position, confirmation: c };
}
