// Reads the Book set-fields answers with (Calibre's book_as_json, unlike /ajax/book) into its
// Fields by name: a custom column is a flat `#key`, a rating is twice its stars, an unset date is
// "None" (or the year-101 sentinel), and a Field Calibre has no value for is left out.
import type { JsonObject } from "../../domain/kernel/json.js";
import type { FieldValue, StoredFields } from "../../domain/write/field-values.js";

/** The built-in Fields a write sets, as book_as_json names them. */
const FIELDS = new Set([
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
]);

const isUnsetDate = (value: FieldValue): boolean =>
  typeof value === "string" && (value === "None" || value.startsWith("0101-01-01"));

function fieldValue(field: string, value: FieldValue): FieldValue {
  if (field === "rating" && typeof value === "number") return value / 2;
  if (field === "pubdate" && isUnsetDate(value)) return null;
  return value;
}

/** The Fields of one Book in a set-fields answer, by Field name, in the units of /ajax/book. */
export function parseStoredFields(json: JsonObject): StoredFields {
  const fields = Object.entries(json)
    .filter(([field]) => FIELDS.has(field) || field.startsWith("#"))
    .map(([field, value]): [string, FieldValue] => [field, fieldValue(field, value)]);
  return Object.fromEntries(fields);
}
