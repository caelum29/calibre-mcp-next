// One Book's Field update, as `calibre_update_book` makes it: which changes a call's Field edits
// become (identifiers merged by scheme), whether a Book read back holds
// them (ADR-0027), and the diff of only the Fields that changed (#202). Pure: the use-case in
// app/update-book.ts reads the Book and sends the write.
import type { Book, CustomField, SettableFields } from "../book/book.js";
import type { JsonValue } from "../kernel/json.js";
import { oneLine } from "../kernel/one-line.js";
import { err, ok, type Result } from "../kernel/result.js";
import type { LibrarySpelling } from "../library/category-item.js";
import {
  matchesIntended,
  sameFieldValue,
  type ChangeValue,
  type FieldChanges,
  type FieldValue,
  type StoredFields,
} from "./field-values.js";
import { customRatingToWrite, type RatingOffHalfStep } from "./field-edit-rules.js";
import { mergeIdentifierChanges } from "./merge-identifiers.js";
import { spellingLine } from "./spelling-text.js";

/** A custom column value as a call sets it; null clears it. */
export type CustomValue = string | number | boolean | string[] | null;

/** The Fields one call sets on one Book; a Field left out keeps its value. */
export interface FieldEdits {
  title?: string | undefined;
  authors?: string[] | undefined;
  tags?: string[] | undefined;
  /** Series name; an empty string removes the Book from its series. */
  series?: string | undefined;
  /** Position in the series (1, 2.5). */
  seriesIndex?: number | undefined;
  /** Stars, 0 to 5 in half steps; 0 clears the rating. */
  rating?: number | undefined;
  publisher?: string | undefined;
  /** A date; a bare year or year-month is pinned to its first day (#423). */
  pubdate?: string | undefined;
  /** English names or ISO 639 codes; the Field edit rules write each as its ISO 639-3 code (#283). */
  languages?: string[] | undefined;
  /** By scheme: a listed scheme is set, a null one removed, an unlisted one kept (#563). */
  identifiers?: Record<string, string | null> | undefined;
  /** By lookup name with its `#` (`#shelf`). */
  customFields?: Record<string, CustomValue> | undefined;
}

/**
 * Why the call's Field edits cannot be written: it sets none, a custom column the Book lacks, or a
 * custom rating Calibre would not store as asked.
 */
export type InvalidInput =
  | { code: "invalid_input"; reason: "no_fields" }
  | RatingOffHalfStep
  | {
      code: "invalid_input";
      reason: "unknown_custom_field";
      /** The custom column keys the call named that the Book does not have. */
      unknown: string[];
      /** The custom column keys the Book has that a call may set. */
      known: string[];
    };

/** One Field the write changed: its value before and after, as stored. The tool reports it in structuredContent as it is. */
export type FieldDiff = {
  field: string;
  before: JsonValue;
  after: JsonValue;
};

/** What one update did to one Book; the tool maps it to its structuredContent. */
export type BookUpdate = {
  libraryId: string;
  bookId: number;
  title: string;
  /** Only the Fields whose stored value changed; empty when each already held the value asked for. */
  changed: FieldDiff[];
  /** The write's answer was lost, and one read of the Book showed every Field it set (ADR-0027). */
  confirmedByReRead: boolean;
  /** The values written in the Library's spelling, not the case asked for; absent when there are none. Text only (ADR-0039). */
  librarySpellings?: LibrarySpelling[];
};

/** The built-in Fields a call may set, by Calibre's names (also their wire names), in the order a diff lists them. */
export const BUILT_IN_FIELDS = [
  "title",
  "authors",
  "tags",
  "series",
  "series_index",
  "rating",
  "publisher",
  "pubdate",
  "languages",
  "identifiers",
] as const;

/** The edit that sets each built-in Field: Field names are Calibre's own, edits are camelCase. */
const EDIT_OF: Record<(typeof BUILT_IN_FIELDS)[number], Exclude<keyof FieldEdits, "customFields">> = {
  title: "title",
  authors: "authors",
  tags: "tags",
  series: "series",
  series_index: "seriesIndex",
  rating: "rating",
  publisher: "publisher",
  pubdate: "pubdate",
  languages: "languages",
  identifiers: "identifiers",
};

/** Custom columns a call may set: not long-text ones, whose HTML no tool shows (see bookFields). */
const settableColumns = (columns: readonly CustomField[]): string[] =>
  columns.flatMap((field) => (field.datatype === "comments" ? [] : [field.key]));

/** The custom rating columns of a Book: the port speaks their stars, as the Book's own rating's (#398). */
export const ratingColumnsOf = (columns: readonly CustomField[]): string[] =>
  columns.flatMap((field) => (field.datatype === "rating" ? [field.key] : []));

/**
 * The set-fields changes `edits` become on a Book with these custom `columns`, or why a custom
 * column cannot be written. `edits` already passed the Field edit rules (#278). Also
 * calibre_update_books' rule (#246).
 */
export function fieldChangesOf(columns: readonly CustomField[], edits: FieldEdits): Result<FieldChanges, InvalidInput> {
  const changes: Record<string, ChangeValue> = {};
  for (const field of BUILT_IN_FIELDS) {
    const value = edits[EDIT_OF[field]];
    if (value !== undefined) changes[field] = value;
  }
  const custom = Object.entries(edits.customFields ?? {});
  const known = settableColumns(columns);
  const unknown = custom.map(([key]) => key).filter((key) => !known.includes(key));
  if (unknown.length > 0) return err({ code: "invalid_input", reason: "unknown_custom_field", unknown, known });
  const ratings = ratingColumnsOf(columns);
  for (const [key, value] of custom) {
    const written = ratings.includes(key) ? customRatingToWrite(key, value) : ok(value);
    if (!written.ok) return written;
    changes[key] = written.value;
  }
  return ok(changes);
}

/** The set-fields changes a call's edits become on `book`, or why they cannot be written. */
export function changesFor(book: Book, edits: FieldEdits): Result<FieldChanges, InvalidInput> {
  const fieldChanges = fieldChangesOf(book.customFields, edits);
  if (!fieldChanges.ok) return fieldChanges;
  const changes = fieldChanges.value;
  if (Object.keys(changes).length === 0) return err({ code: "invalid_input", reason: "no_fields" });
  // set-fields replaces the whole map, so the Book's other schemes are written back with it (#563)
  return ok(mergeIdentifierChanges(book, changes));
}

/** A Book's Fields by Field name, in the units of `/ajax/book`, as a write's changes name them. */
export function storedFieldsOf(book: Book): StoredFields {
  return {
    title: book.title,
    ...settableFieldsOf(book),
    series_index: book.series?.index ?? null,
    identifiers: book.identifiers,
  };
}

/** The Fields calibre_update_books sets, tags and authors among them, by Field name as stored (#246). */
export function settableFieldsOf(book: SettableFields & Pick<Book, "authors" | "tags">): StoredFields {
  const custom = book.customFields.map((field): [string, FieldValue] => [field.key, field.value]);
  return {
    authors: book.authors,
    tags: book.tags,
    series: book.series?.name ?? null,
    rating: book.rating,
    publisher: book.publisher ?? null,
    pubdate: book.published ?? null,
    languages: book.languages,
    ...Object.fromEntries(custom),
  };
}

/** Whether `stored` holds every value `changes` asked for, allowing for how Calibre stores it. */
export function changesHeld(
  stored: StoredFields,
  changes: FieldChanges,
  _dateColumns: readonly string[] = [],
): boolean {
  return Object.entries(changes).every(([field, value]) => matchesIntended(field, stored[field], value));
}

/** The Fields `changes` names whose stored value differs between `before` and `after`. */
export function fieldDiff(
  { before, after }: { before: StoredFields; after: StoredFields },
  changes: FieldChanges,
  _dateColumns: readonly string[] = [],
): FieldDiff[] {
  return Object.keys(changes)
    .filter((field) => !sameFieldValue(before[field], after[field]))
    .map((field) => ({ field, before: jsonOf(before[field]), after: jsonOf(after[field]) }));
}

/**
 * The Fields of `changes` whose stored value does not hold the one asked for yet, before and after:
 * a Preview's diff, with no change shown where Calibre would store the same value (#202, #246).
 */
export function pendingDiff(
  stored: StoredFields,
  changes: FieldChanges,
  _dateColumns: readonly string[] = [],
): FieldDiff[] {
  return Object.entries(changes).flatMap(([field, value]) =>
    matchesIntended(field, stored[field], value)
      ? []
      : [{ field, before: jsonOf(stored[field]), after: jsonOf(value) }],
  );
}

/** A Field value as JSON: absent is null. */
function jsonOf(value: FieldValue): JsonValue {
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.map((item: FieldValue) => jsonOf(item));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonOf(item)]));
}

/** Longest value a diff line shows: a Field the model set may be long. */
const MAX_SHOWN_VALUE = 120;

/** One value as a diff line shows it: JSON, cut at MAX_SHOWN_VALUE characters. */
export function shown(value: JsonValue): string {
  const json = JSON.stringify(value);
  return json.length > MAX_SHOWN_VALUE ? `${json.slice(0, MAX_SHOWN_VALUE - 1)}…` : json;
}

/**
 * The update as text: what changed, each value written in the Library's spelling instead of the case
 * asked for (ADR-0039), each changed Field before → after, and how it was confirmed.
 */
export function formatBookUpdate(update: BookUpdate): string {
  const head = `Updated Book ${update.bookId} in Library ${update.libraryId}: ${oneLine(update.title)}.`;
  const changed =
    update.changed.length === 0
      ? " No Field changed: each already held the value asked for."
      : ` Changed: ${update.changed.map((diff) => diff.field).join(", ")}.`;
  const lines = [
    head + changed,
    ...(update.librarySpellings ?? []).map((spelling) => spellingLine("wrote", spelling)),
    ...update.changed.map((d) => `- ${d.field}: ${shown(d.before)} → ${shown(d.after)}`),
  ];
  if (update.confirmedByReRead) {
    // The model must not repeat a write that already landed (#342, #413).
    lines.push(
      "Confirmed by re-read: the Content Server's answer to the write was lost, and a read of the Book shows every Field the call set. Do not send it again.",
    );
  }
  return lines.join("\n");
}

/** What the model reads when the Field edits cannot be written, and what it may pass instead. */
export function describeInvalidInput(error: Exclude<InvalidInput, RatingOffHalfStep>): string {
  if (error.reason === "no_fields") {
    return "The call sets no Field. Pass at least one Field to set, such as tags or identifiers.";
  }
  const known = error.known.length > 0 ? error.known.join(", ") : "none";
  return `The Book has no custom column ${error.unknown.join(", ")} that this tool can set (long-text columns are left out). Its custom columns: ${known}. Check the names with calibre_get_book.`;
}
