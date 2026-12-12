// The Cursor of a Folder import (GLOSSARY: Cursor, ADR-0047, #572): where the next page of
// calibre_add_books starts. Pure.
import type { InvalidCursor } from "../kernel/cursor.js";

/** What the pages of a run did so far, per outcome, and how many added files were no_text. */
export interface RunTotals {
  added: number;
  duplicate: number;
  refused: number;
  unconfirmed: number;
  noText: number;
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
}

/** Why a Cursor of calibre_add_books was refused, beyond the kernel's reasons. */
export type AddCursorReason = "other_library" | "other_folder" | "other_options";

/** The token of a position. */
export function encodeAddCursor(position: AddPosition): string {
  throw new Error(`not implemented: encodeAddCursor after ${position.after}`);
}

/** The position a token names, or why it was refused. */
export function decodeAddCursor(token: string): AddPosition | InvalidCursor {
  throw new Error(`not implemented: decodeAddCursor ${token}`);
}

/** What the model reads when calibre_add_books refused a cursor: why, and how to go on. */
export function describeInvalidAddCursor(error: InvalidCursor<AddCursorReason>): string {
  throw new Error(`not implemented: describeInvalidAddCursor ${error.reason}`);
}
