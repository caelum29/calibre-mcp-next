// Reads set-fields' answer (Calibre's book_as_json, not /ajax/book's shape) into Fields by name:
// a flat `#key` per custom column, a rating (custom rating columns too) twice its stars, an unset
// date "None" or year 101.
import type { JsonObject } from "../../domain/kernel/json.js";
import { BUILT_IN_FIELDS, COMMENTS_FIELD } from "../../domain/write/book-update.js";
import type { FieldValue, StoredFields } from "../../domain/write/field-values.js";

// What a write can set, so the answer reads back exactly those Fields.
const FIELDS: ReadonlySet<string> = new Set([...BUILT_IN_FIELDS, COMMENTS_FIELD]);

const isUnsetDate = (value: FieldValue): boolean =>
  typeof value === "string" && (value === "None" || value.startsWith("0101-01-01"));

/** Whether Calibre stores `field` as twice its stars: the Book's own rating, or a custom rating column. */
export const isRatingField = (field: string, ratingColumns: readonly string[]): boolean =>
  field === "rating" || ratingColumns.includes(field);

function fieldValue(field: string, value: FieldValue, ratingColumns: readonly string[]): FieldValue {
  if (isRatingField(field, ratingColumns) && typeof value === "number") return value / 2;
  if (field === "pubdate" && isUnsetDate(value)) return null;
  return value;
}

/**
 * The Fields of one Book in a set-fields answer, by Field name, in the units of /ajax/book:
 * `ratingColumns` names the custom rating columns, whose flat value carries no datatype (#398).
 */
export function parseStoredFields(json: JsonObject, ratingColumns: readonly string[]): StoredFields {
  const fields = Object.entries(json)
    .filter(([field]) => FIELDS.has(field) || field.startsWith("#"))
    .map(([field, value]): [string, FieldValue] => [field, fieldValue(field, value, ratingColumns)]);
  return Object.fromEntries(fields);
}
