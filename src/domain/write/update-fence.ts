// calibre_update_book's long values (#631): the Book's title and each value of a changed short Field
// go inside the Untrusted fence when long, in the text line and in structuredContent. Pure.
import { isLongValue, type FenceLongValue } from "../book-text/long-value.js";
import type { CustomField } from "../book/book.js";
import type { JsonValue } from "../kernel/json.js";
import type { BookUpdate, FieldDiff } from "./book-update.js";

const stringsOf = (value: JsonValue): string[] => {
  if (typeof value === "string") return [value];
  if (typeof value !== "object" || value === null) return [];
  return Object.values(value).flatMap(stringsOf);
};

/** The changed enumeration columns holding a long value: the human's own list, so never fenced (#630). */
export function longEnumerationsOf(columns: readonly CustomField[], changed: readonly FieldDiff[]): string[] {
  return changed.flatMap(({ field, before, after }) =>
    columns.some((column) => column.key === field && column.datatype === "enumeration") &&
    [before, after].flatMap(stringsOf).some(isLongValue)
      ? [field]
      : [],
  );
}

/** A changed value with each long string put through `fenceLong`, a list or a map one by one. */
function fencedValue(value: JsonValue, fenceLong: FenceLongValue): JsonValue {
  if (typeof value === "string") return fenceLong(value);
  if (Array.isArray(value)) return value.map((item) => fencedValue(item, fenceLong));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fencedValue(item, fenceLong)]));
}

/** A diff entry of a short Field as structuredContent carries it. */
export function shortDiffShown(update: BookUpdate, diff: FieldDiff, fenceLong: FenceLongValue): FieldDiff {
  if (update.longEnumerations?.includes(diff.field)) return diff;
  return { field: diff.field, before: fencedValue(diff.before, fenceLong), after: fencedValue(diff.after, fenceLong) };
}

/** A value as a diff line shows it, `shown` of each part; one holding no long string is shown whole, as ever. */
export function shownWithFence(
  value: JsonValue,
  shown: (part: JsonValue) => string,
  fenceLong: FenceLongValue,
): string {
  if (!stringsOf(value).some(isLongValue)) return shown(value);
  const part = (item: JsonValue): string =>
    typeof item === "string" ? fenceLong(item, shown(item)) : shownWithFence(item, shown, fenceLong);
  if (typeof value === "string") return part(value);
  if (Array.isArray(value)) return `[${value.map(part).join(",")}]`;
  if (typeof value !== "object" || value === null) return shown(value);
  const entries = Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}:${part(item)}`);
  return `{${entries.join(",")}}`;
}
