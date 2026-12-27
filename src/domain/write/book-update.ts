// One Book's Field update, as `calibre_update_book` makes it: which changes a call's Field edits
// become (identifiers merged by scheme), whether a Book read back holds
// them (ADR-0027), and the diff of only the Fields that changed (#202). Pure: the use-case in
// app/update-book.ts reads the Book and sends the write.
import type { Book, CustomField, SettableFields } from "../book/book.js";
import { fenceLongWithLegend, type FenceLongValue } from "../book-text/long-value.js";
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import { calendarDay } from "../book/calendar-day.js";
import type { JsonValue } from "../kernel/json.js";
import { oneLine } from "../kernel/one-line.js";
import { err, ok, type Result } from "../kernel/result.js";
import type { LibrarySpelling } from "../library/category-item.js";
import { droppedMarkupLines, isLongTextDiff, longTextDiffLine, replacedLongTextLines } from "./comments-diff.js";
import {
  holdsDay,
  matchesIntended,
  sameFieldValue,
  type ChangeValue,
  type FieldChanges,
  type FieldValue,
  type StoredFields,
} from "./field-values.js";
import { shownWithFence } from "./update-fence.js";
import {
  customDateToWrite,
  customRatingToWrite,
  type MalformedCustomDate,
  type RatingOffHalfStep,
} from "./field-edit-rules.js";
import { mergeIdentifierChanges } from "./merge-identifiers.js";
import { spellingLine } from "./spelling-text.js";

/** A custom column value as a call sets it; null clears it. */
export type CustomValue = string | number | boolean | string[] | null;

/** The Fields one call sets on one Book; a Field left out keeps its value. */
export interface FieldEdits {
  title?: string | undefined;
  authors?: string[] | undefined;
  /** The Book's author sort as it is to be stored; an empty string clears it (#524). */
  authorSort?: string | undefined;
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
  /** The Book's Comments as HTML, replacing them whole; "" or whitespace clears them (ADR-0049). */
  comments?: string | undefined;
}

/**
 * Why the call's Field edits cannot be written: it sets none, a custom column the Book lacks, or a
 * custom rating or custom date Calibre would not store as asked.
 */
export type InvalidInput =
  | { code: "invalid_input"; reason: "no_fields" }
  | RatingOffHalfStep
  | MalformedCustomDate
  | {
      code: "invalid_input";
      reason: "unknown_custom_field";
      /** The custom column keys the call named that the Book does not have. */
      unknown: string[];
      /** The custom column keys the Book has that a call may set. */
      known: string[];
    };

/**
 * One Field the write changed: its value before and after as stored, except a date the human set,
 * which shows as its day (#431). The tool reports it in structuredContent as it is.
 */
export type FieldDiff = {
  field: string;
  before: JsonValue;
  after: JsonValue;
};

/** One custom column of datatype comments a call set, with what its write removed and lost (ADR-0049). */
export type CommentsColumnReport = {
  field: string;
  /** What the sanitiser removed from the value; absent when it removed nothing. */
  removed?: string[];
  /** The elements the old value held and the new one lacks, for an html column; absent when the write lost none. */
  lostMarkup?: string[];
};

/** What one update did to one Book; the tool maps it to its structuredContent. */
export type BookUpdate = {
  /** The comments columns the call set; absent when it set none. */
  commentsColumns?: CommentsColumnReport[];
  libraryId: string;
  bookId: number;
  title: string;
  /** Only the Fields whose stored value changed; empty when each already held the value asked for. */
  changed: FieldDiff[];
  /** What the sanitiser removed from the Comments the call set; absent when it removed nothing (ADR-0049). */
  commentsRemoved?: string[];
  /** The elements the old Comments held and the new ones lack; absent when the write lost none (ADR-0049). */
  lostMarkup?: string[];
  /** The write's answer was lost, and one read of the Book showed every Field it set (ADR-0027). */
  confirmedByReRead: boolean;
  /** The values written in the Library's spelling, not the case asked for; absent when there are none. Text only (ADR-0039). */
  librarySpellings?: LibrarySpelling[];
  /** The changed enumeration columns holding a long value, which stays bare (#631); absent when there are none. */
  longEnumerations?: string[];
};

/** The built-in Fields a call may set, by Calibre's names (also their wire names), in the order a diff lists them. */
export const BUILT_IN_FIELDS = [
  "title",
  "authors",
  // after authors: Calibre writes the Fields in this order, and new authors compute the sort again (#524)
  "author_sort",
  "tags",
  "series",
  "series_index",
  "rating",
  "publisher",
  "pubdate",
  "languages",
  "identifiers",
  "comments",
] as const;

/** The edit that sets each built-in Field: Field names are Calibre's own, edits are camelCase. */
const EDIT_OF: Record<(typeof BUILT_IN_FIELDS)[number], Exclude<keyof FieldEdits, "customFields">> = {
  title: "title",
  authors: "authors",
  author_sort: "authorSort",
  tags: "tags",
  series: "series",
  series_index: "seriesIndex",
  rating: "rating",
  publisher: "publisher",
  pubdate: "pubdate",
  languages: "languages",
  identifiers: "identifiers",
  comments: "comments",
};

/** Custom columns a call may set: every one but a comments column Calibre interprets as Markdown (#517). */
const settableColumns = (columns: readonly CustomField[]): string[] =>
  columns.flatMap((field) => (field.datatype === "comments" && field.interpretAs === "markdown" ? [] : [field.key]));

/** The custom columns calibre_update_books may set: none of datatype comments, whose text is one Book's own (#517). */
export const bulkColumnsOf = (columns: readonly CustomField[]): CustomField[] =>
  columns.filter((field) => field.datatype !== "comments");

/** The custom rating columns of a Book: the port speaks their stars, as the Book's own rating's (#398). */
export const ratingColumnsOf = (columns: readonly CustomField[]): string[] =>
  columns.flatMap((field) => (field.datatype === "rating" ? [field.key] : []));

/** The custom date columns of a Book: each holds a day the human set (GLOSSARY, Field; #431). */
export const dateColumnsOf = (columns: readonly CustomField[]): string[] =>
  columns.flatMap((field) => (field.datatype === "datetime" ? [field.key] : []));

/** A custom column value as set-fields takes it, under its column's Field edit rule, or why not. */
function customToWrite(
  column: CustomField | undefined,
  value: CustomValue,
): Result<ChangeValue, RatingOffHalfStep | MalformedCustomDate> {
  if (column?.datatype === "rating") return customRatingToWrite(column.key, value);
  if (column?.datatype === "datetime") return customDateToWrite(column.key, value);
  return ok(value);
}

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
  for (const [key, value] of custom) {
    const column = columns.find((field) => field.key === key);
    const written = customToWrite(column, value);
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
export function storedFieldsOf(
  book: SettableFields & Pick<Book, "title" | "authors" | "authorSort" | "tags" | "identifiers" | "comments">,
): StoredFields {
  return {
    title: book.title,
    author_sort: book.authorSort ?? null,
    ...settableFieldsOf(book),
    series_index: book.series?.index ?? null,
    identifiers: book.identifiers,
    comments: book.comments ?? null,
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

/**
 * Whether a stored value holds the one asked for, allowing for how Calibre stores it: one of the
 * custom `dateColumns` by its calendar day (#431).
 */
const holdsIn =
  (dateColumns: readonly string[]) =>
  (field: string, stored: FieldValue, intended: ChangeValue): boolean =>
    dateColumns.includes(field) ? holdsDay(stored, intended) : matchesIntended(field, stored, intended);

/** A Field value as a diff shows it: a date the human set as its day (#431), an empty one as is; else as JSON. */
const shownIn =
  (dateColumns: readonly string[]) =>
  (field: string, value: FieldValue): JsonValue =>
    (field === "pubdate" || dateColumns.includes(field)) && typeof value === "string" && value !== ""
      ? calendarDay(value)
      : jsonOf(value);

/**
 * Whether `stored` holds every value `changes` asked for, allowing for how Calibre stores it;
 * `dateColumns` names the custom date columns (#431).
 */
export function changesHeld(stored: StoredFields, changes: FieldChanges, dateColumns: readonly string[]): boolean {
  const holds = holdsIn(dateColumns);
  return Object.entries(changes).every(([field, value]) => holds(field, stored[field], value));
}

/** The Fields `changes` names whose stored value differs between `before` and `after`, a date as its day. */
export function fieldDiff(
  { before, after }: { before: StoredFields; after: StoredFields },
  changes: FieldChanges,
  dateColumns: readonly string[],
): FieldDiff[] {
  const show = shownIn(dateColumns);
  return Object.keys(changes)
    .filter((field) => !sameFieldValue(before[field], after[field]))
    .map((field) => ({ field, before: show(field, before[field]), after: show(field, after[field]) }));
}

/**
 * The Fields of `changes` whose stored value does not hold the one asked for yet, before and after:
 * a Preview's diff, with no change shown where Calibre would store the same value (#202, #246, #431).
 */
export function pendingDiff(stored: StoredFields, changes: FieldChanges, dateColumns: readonly string[]): FieldDiff[] {
  const holds = holdsIn(dateColumns);
  const show = shownIn(dateColumns);
  return Object.entries(changes).flatMap(([field, value]) =>
    holds(field, stored[field], value)
      ? []
      : [{ field, before: show(field, stored[field]), after: show(field, value) }],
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

/** One changed Field as a text line: before → after, a long value inside the fence. */
function diffLine(update: BookUpdate, diff: FieldDiff, fenceLong: FenceLongValue): string {
  if (isLongTextDiff(update, diff)) return longTextDiffLine(diff);
  const show = update.longEnumerations?.includes(diff.field)
    ? shown
    : (value: JsonValue): string => shownWithFence(value, shown, fenceLong);
  return `- ${diff.field}: ${show(diff.before)} → ${show(diff.after)}`;
}

/**
 * The update as text: what changed, each value written in the Library's spelling instead of the case
 * asked for (ADR-0039), each changed Field before → after, and how it was confirmed.
 */
export function formatBookUpdate(update: BookUpdate, fence: UntrustedFence | null = null): string {
  // without a fence nothing is wrapped: the long values stay as they are
  const long = fenceLongWithLegend(fence ? (text) => fence.wrap(text) : (text) => text);
  const title = long.fenceLong(update.title, oneLine(update.title));
  const head = `Updated Book ${update.bookId} in Library ${update.libraryId}: ${title}.`;
  const changed =
    update.changed.length === 0
      ? " No Field changed: each already held the value asked for."
      : ` Changed: ${update.changed.map((diff) => diff.field).join(", ")}.`;
  const spellings = (update.librarySpellings ?? []).map((spelling) =>
    spellingLine("wrote", { ...spelling, written: long.fenceLong(spelling.written) }),
  );
  const diffs = update.changed.map((d) => diffLine(update, d, long.fenceLong));
  const legend = fence ? long.legend() : [];
  const lines = [head + changed, ...legend, ...spellings, ...diffs, ...droppedMarkupLines(update)];
  if (update.confirmedByReRead) {
    // The model must not repeat a write that already landed (#342, #413).
    lines.push(
      "Confirmed by re-read: the Content Server's answer to the write was lost, and a read of the Book shows every Field the call set. Do not send it again.",
    );
  }
  // Last: the old long texts can be long, and what the model must act on comes before them.
  const replaced = replacedLongTextLines(update, fence);
  // the legend is said once: the replaced long texts bring their own only when no value above was fenced
  lines.push(...(legend.length > 0 ? replaced.filter((line) => line !== UNTRUSTED_FENCE_LEGEND) : replaced));
  return lines.join("\n");
}

/** What the model reads when the Field edits cannot be written, and what it may pass instead. */
export function describeInvalidInput(error: Exclude<InvalidInput, RatingOffHalfStep | MalformedCustomDate>): string {
  if (error.reason === "no_fields") {
    return "The call sets no Field. Pass at least one Field to set, such as tags or identifiers.";
  }
  const known = error.known.length > 0 ? error.known.join(", ") : "none";
  return `The Book has no custom column ${error.unknown.join(", ")} that this tool can set (Markdown columns are left out). Its custom columns: ${known}. Check the names with calibre_get_book.`;
}
