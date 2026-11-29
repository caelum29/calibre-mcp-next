// One Book's Field update, as `calibre_update_book` makes it: which changes a call's Field edits
// become (a partial pubdate pinned, identifiers merged by scheme), whether a Book read back holds
// them (ADR-0027), and the diff of only the Fields that changed (#202). Pure: the use-case in
// app/update-book.ts reads the Book and sends the write.
import type { Book } from "../book/book.js";
import type { Result } from "../kernel/result.js";
import type { FieldChanges, FieldValue, StoredFields } from "./field-values.js";

/** A custom column value as a call sets it; null clears it. */
export type CustomValue = string | number | boolean | string[] | null;

/** The Fields one call sets on one Book; a Field left out keeps its value. */
export interface FieldEdits {
  title?: string | undefined;
  authors?: string[] | undefined;
  tags?: string[] | undefined;
  /** Series name; an empty string removes the Book from its series. */
  series?: string | undefined;
  series_index?: number | undefined;
  /** Stars, 0 to 5 in half steps; 0 clears the rating. */
  rating?: number | undefined;
  publisher?: string | undefined;
  /** A date; a bare year or year-month is pinned to its first day (#423). */
  pubdate?: string | undefined;
  /** Language names or ISO codes, as Calibre accepts them. */
  languages?: string[] | undefined;
  /** By scheme: a listed scheme is set, a null one removed, an unlisted one kept (#563). */
  identifiers?: Record<string, string | null> | undefined;
  /** By lookup name with its `#` (`#shelf`). */
  custom_fields?: Record<string, CustomValue> | undefined;
}

/** Why the call's Field edits cannot be written: it sets none, or a custom column the Book lacks. */
export interface InvalidInput {
  code: "invalid_input";
  reason: "no_fields" | "unknown_custom_field";
  /** The custom column keys the call named that the Book does not have. */
  unknown: string[];
  /** The custom column keys the Book has that a call may set. */
  known: string[];
}

/** One Field the write changed: its value before and after, as stored. */
export interface FieldDiff {
  field: string;
  before: FieldValue;
  after: FieldValue;
}

/** What one update did to one Book. */
export interface BookUpdate {
  libraryId: string;
  bookId: number;
  title: string;
  /** Only the Fields whose stored value changed; empty when each already held the value asked for. */
  changed: FieldDiff[];
  /** The write's answer was lost, and one read of the Book showed every Field it set (ADR-0027). */
  confirmedByReRead: boolean;
}

/** The set-fields changes a call's edits become on `book`, or why they cannot be written. */
export function changesFor(book: Book, edits: FieldEdits): Result<FieldChanges, InvalidInput> {
  throw new Error(`not implemented: changesFor(${book.id}, ${Object.keys(edits).join(",")})`);
}

/** A Book's Fields by Field name, in the units of `/ajax/book`, as a write's changes name them. */
export function storedFieldsOf(book: Book): StoredFields {
  throw new Error(`not implemented: storedFieldsOf(${book.id})`);
}

/** Whether `stored` holds every value `changes` asked for, allowing for how Calibre stores it. */
export function changesHeld(stored: StoredFields, changes: FieldChanges): boolean {
  throw new Error(`not implemented: changesHeld(${String(stored)}, ${String(changes)})`);
}

/** The Fields `changes` names whose stored value differs between `before` and `after`. */
export function fieldDiff(before: StoredFields, after: StoredFields, changes: FieldChanges): FieldDiff[] {
  throw new Error(`not implemented: fieldDiff(${String(before)}, ${String(after)}, ${String(changes)})`);
}
