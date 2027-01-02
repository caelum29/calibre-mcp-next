// Reads Calibre's `/ajax/book/<id>/<library>` JSON into a Book. Calibre's own shape: `rating` is
// already in stars, empty values are null, an unset `pubdate` is the string "None" (or the
// year-101 sentinel), and custom columns sit under `user_metadata` with their value in `#value#`,
// read as Calibre means it (#398), its datatype by `readDatatype` (#430). Undefined when the body
// does not have that shape.
import type { FormatSize } from "../../domain/book/book-files.js";
import type { Book, BookSummaryRecord, CustomField, FieldValue, SettableFields } from "../../domain/book/book.js";
import type { CalibreDatatype } from "../../domain/book/field-display.js";
import { LONG_TEXT_FORMS, type LongTextForm } from "../../domain/book/long-text.js";
import type { JsonObject, JsonValue } from "../../domain/kernel/json.js";
import type { ReadDatatype } from "./datatype.js";

type Field = JsonValue | undefined;

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isObject = (value: Field): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isStrings = (value: Field): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** A string, or undefined for Calibre's null; `false` when the value is something else. */
function optionalString(value: Field): string | undefined | false {
  if (value === null || value === undefined) return undefined;
  return typeof value === "string" ? value : false;
}

/** Calibre writes an unset date as "None", or as the year 101 in older libraries. */
const isUnsetDate = (value: string): boolean => value === "None" || value.startsWith("0101-01-01");

function customValue(value: Field): FieldValue | undefined {
  if (value === null || value === undefined) return null;
  const scalar = typeof value === "string" || typeof value === "number" || typeof value === "boolean";
  return scalar || isStrings(value) ? value : undefined;
}

/**
 * A custom value as Calibre means it: /ajax/book writes an unset date as "None" (or year 101) and
 * a custom rating in Calibre's 0–10, halving only the standard `rating`.
 */
function asCalibreMeansIt(datatype: CalibreDatatype, value: FieldValue): FieldValue {
  if (datatype === "datetime" && typeof value === "string" && isUnsetDate(value)) return null;
  if (datatype === "rating" && typeof value === "number") return value / 2;
  return value;
}

/** A series-like column's number for the Book: Calibre's `#extra#`, absent when the Book is not on it. */
function seriesIndexOf(datatype: CalibreDatatype, value: FieldValue, extra: Field): number | undefined {
  return datatype === "series" && value !== null && typeof extra === "number" ? extra : undefined;
}

/**
 * How Calibre interprets a long-text column's value: its `display.interpret_as`, HTML (Calibre's
 * default) when it gives none or one added later; undefined for any other datatype (#472).
 */
function interpretAsOf(datatype: CalibreDatatype, display: Field): LongTextForm | undefined {
  if (datatype !== "comments") return undefined;
  const form = isObject(display) ? display["interpret_as"] : undefined;
  return LONG_TEXT_FORMS.find((known) => known === form) ?? "html";
}

function customFields(json: Field, readDatatype: ReadDatatype): CustomField[] | undefined {
  if (json === undefined || json === null) return [];
  if (!isObject(json)) return undefined;
  const fields: CustomField[] = [];
  for (const [key, column] of Object.entries(json)) {
    if (!isObject(column)) return undefined;
    const { name, datatype: calibreName } = column;
    const raw = customValue(column["#value#"]);
    if (typeof name !== "string" || typeof calibreName !== "string" || raw === undefined) return undefined;
    const datatype = readDatatype(key, calibreName);
    const value = asCalibreMeansIt(datatype, raw);
    const separator = separatorOf(column["is_multiple2"]);
    const index = seriesIndexOf(datatype, value, column["#extra#"]);
    const interpretAs = interpretAsOf(datatype, column["display"]);
    fields.push({
      key,
      name,
      datatype,
      value,
      ...(separator !== undefined && { separator }),
      ...(index !== undefined && { index }),
      ...(interpretAs !== undefined && { interpretAs }),
    });
  }
  return fields;
}

/** What separates the values of a column that holds several: Calibre gives `{}` for a column of one value. */
function separatorOf(isMultiple: Field): string | undefined {
  const separator = isObject(isMultiple) ? isMultiple["ui_to_list"] : undefined;
  return typeof separator === "string" ? separator : undefined;
}

/** A Book's identifiers by scheme, as `/ajax/book` and `/ajax/books` give them; none is `{}`. */
export function identifiersOf(json: Field): Record<string, string> | undefined {
  if (json === undefined || json === null) return {};
  if (!isObject(json)) return undefined;
  const identifiers: Record<string, string> = {};
  for (const [scheme, value] of Object.entries(json)) {
    if (typeof value !== "string") return undefined;
    identifiers[scheme] = value;
  }
  return identifiers;
}

function seriesOf(json: JsonObject): Book["series"] | false {
  const name = optionalString(json["series"]);
  if (name === false) return false;
  if (name === undefined) return undefined;
  const index = json["series_index"];
  return { name, index: typeof index === "number" ? index : 1 };
}

type OptionalFields = Pick<Book, "series" | "comments" | "publisher" | "published">;

/** The Fields a Book may lack, set only when Calibre has them; false when one has the wrong type. */
function optionalFields(json: JsonObject): OptionalFields | false {
  const series = seriesOf(json);
  const comments = optionalString(json["comments"]);
  const publisher = optionalString(json["publisher"]);
  const pubdate = optionalString(json["pubdate"]);
  if (series === false || comments === false || publisher === false || pubdate === false) return false;
  const fields: OptionalFields = {};
  if (series) fields.series = series;
  if (comments !== undefined) fields.comments = comments;
  if (publisher !== undefined) fields.publisher = publisher;
  if (pubdate !== undefined && !isUnsetDate(pubdate)) fields.published = pubdate;
  return fields;
}

/** The Fields every Book has; undefined when one is missing or of the wrong type. */
function requiredFields(json: JsonObject) {
  const { title, uuid, authors, formats, last_modified: lastModified, timestamp: added } = json;
  const tags = json["tags"] ?? [];
  const languages = json["languages"] ?? [];
  const rating = json["rating"] ?? 0;
  if (typeof title !== "string" || typeof uuid !== "string" || typeof lastModified !== "string") return undefined;
  if (typeof added !== "string" || typeof rating !== "number") return undefined;
  const upper = formatsOf(formats);
  if (!isStrings(authors) || upper === undefined || !isStrings(tags) || !isStrings(languages)) return undefined;
  return { title, uuid, lastModified, added, rating, authors, formats: upper, tags, languages };
}

/** A Book's Formats in upper case (`EPUB`), as Calibre lists them in lower case; undefined when unreadable. */
function formatsOf(json: Field): string[] | undefined {
  return isStrings(json) ? json.map((f) => f.toUpperCase()) : undefined;
}

/**
 * Each Format's file size and `mtime` from `format_metadata` (#491, #915); a Format Calibre gives no size for is left
 * out, so a Book with a missing file is still read.
 */
function formatSizesFromMetadata(json: Field): FormatSize[] | undefined {
  if (!isObject(json)) return undefined;
  return Object.entries(json).flatMap(([format, file]) => {
    const { size, mtime } = isObject(file) ? file : {};
    if (typeof size !== "number") return [];
    return [{ format: format.toUpperCase(), size, ...(typeof mtime === "string" && { mtime }) }];
  });
}

/** Calibre's stored author sort; an empty one, which it gives as "", is left out. */
function authorSortOf(json: Field): Pick<Book, "authorSort"> {
  return typeof json === "string" && json !== "" ? { authorSort: json } : {};
}

/** What a Book summary carries beside its Fields: its uuid, identifiers, Formats and their sizes, author sort and Comments. */
type SummaryExtras = Pick<
  BookSummaryRecord,
  "uuid" | "identifiers" | "formats" | "formatSizes" | "authorSort" | "comments"
>;

/**
 * A summary's identifiers (the Metadata checks read its ISBN, #456), its Formats (calibre_find_duplicates
 * ranks a Target Book by them, #490) with each file's size (#491) and `mtime`, its author sort (#458) and its Comments (calibre_find_books shows
 * an excerpt, #680); undefined when one is unreadable.
 */
export function summaryExtras(entry: JsonObject): SummaryExtras | undefined {
  const identifiers = identifiersOf(entry["identifiers"]);
  const listed = entry["formats"];
  const formats = listed === undefined ? undefined : formatsOf(listed);
  const comments = optionalString(entry["comments"]);
  if (!identifiers || comments === false || (listed !== undefined && formats === undefined)) return undefined;
  const formatSizes = formatSizesFromMetadata(entry["format_metadata"]);
  const { uuid } = entry;
  return {
    ...(typeof uuid === "string" && { uuid }),
    identifiers,
    ...(formats !== undefined && { formats }),
    ...(formatSizes !== undefined && { formatSizes }),
    ...authorSortOf(entry["author_sort"]),
    ...(comments !== undefined && { comments }),
  };
}

export function parseBookJson(json: unknown, id: number, readDatatype: ReadDatatype): Book | undefined {
  if (!isRecord(json)) return undefined;
  const required = requiredFields(json);
  const optional = optionalFields(json);
  const identifiers = identifiersOf(json["identifiers"]);
  const custom = customFields(json["user_metadata"], readDatatype);
  if (!required || optional === false || !identifiers || !custom) return undefined;
  const authorSort = authorSortOf(json["author_sort"]);
  const formatSizes = formatSizesFromMetadata(json["format_metadata"]);
  return {
    id,
    ...required,
    ...(formatSizes && { formatSizes }),
    ...authorSort,
    ...optional,
    identifiers,
    customFields: custom,
  };
}

/**
 * The Fields calibre_update_books sets besides tags, from one Book's JSON in `/ajax/book` or
 * `/ajax/books` (#246); undefined when one has the wrong type. Absent values as in {@link parseBookJson}.
 */
export function parseSettableFields(json: JsonObject, readDatatype: ReadDatatype): SettableFields | undefined {
  const optional = optionalFields(json);
  const columns = customFields(json["user_metadata"], readDatatype);
  const languages = json["languages"] ?? [];
  const rating = json["rating"] ?? 0;
  if (optional === false || !columns || typeof rating !== "number" || !isStrings(languages)) return undefined;
  const { series, publisher, published } = optional;
  return {
    ...(series && { series }),
    ...(publisher !== undefined && { publisher }),
    ...(published !== undefined && { published }),
    rating,
    languages,
    customFields: columns,
  };
}
