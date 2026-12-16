// How a value that is there shows, one rule per Calibre datatype (#429): calibre_get_book's Field
// lines and calibre_find_books' sort key both read it, so the two tools never show one value two
// ways. Each caller keeps its own words for no value. Pure.
import { isLongValue } from "../book-text/long-value.js";
import type { FieldValue } from "./book.js";
import { calendarDay } from "./calendar-day.js";

/** The datatypes Calibre gives a column; standard Fields have one of them too. */
export const CALIBRE_DATATYPES = [
  "text",
  "comments",
  "series",
  "enumeration",
  "int",
  "float",
  "rating",
  "bool",
  "datetime",
  "composite",
] as const;
export type CalibreDatatype = (typeof CALIBRE_DATATYPES)[number];

/** A value that is there: Calibre writes an empty Field as null, "" or []. */
type Present = Exclude<FieldValue, null>;

/** A value as a Book shows it: its words, and what a structured result carries for it. */
export interface ShownValue {
  text: string;
  value: Present;
}

/** How one datatype shows a value that is there. */
interface Display {
  /** The words for `value`; null when the value means none. */
  text: (value: Present, index: number | undefined) => string | null;
  /** A structured result carries the words, not Calibre's value: a date as the day the human set. */
  valueIsText?: true;
}

const raw = (value: Present): string => (Array.isArray(value) ? value.join(", ") : String(value));
const asIs: Display = { text: raw };

// Every datatype needs a row: a new one fails typecheck until it has one.
const DISPLAY: Record<CalibreDatatype, Display | null> = {
  // Untrusted HTML from the web and from files: never shown bare, only fenced, by the long-text rule (#472).
  comments: null,
  datetime: { text: (value) => calendarDay(String(value)), valueIsText: true },
  // Calibre keeps an unrated Book's rating as 0 stars.
  rating: { text: (stars) => (stars === 0 ? null : `${raw(stars)} of 5 stars`) },
  // As Calibre's own book list writes a series and its number.
  series: { text: (name, index) => (index === undefined ? raw(name) : `${raw(name)} [${index}]`) },
  bool: { text: (value) => (value === true ? "yes" : "no") },
  int: asIs,
  float: asIs,
  text: asIs,
  enumeration: asIs,
  composite: asIs,
};

/** Whether `datatype` is one Calibre gives a column today. */
export const isCalibreDatatype = (datatype: string): datatype is CalibreDatatype =>
  CALIBRE_DATATYPES.some((d) => d === datatype);

/** The row for `datatype`; a datatype Calibre may add later shows as its value. */
const displayOf = (datatype: string): Display | null => (isCalibreDatatype(datatype) ? DISPLAY[datatype] : asIs);

/** Whether a Field of `datatype` is shown bare: a long-text column shows only inside the fence (long-text.ts). */
export const isShown = (datatype: string): boolean => displayOf(datatype) !== null;

/** Calibre writes an empty Field as null, "" or []. */
const isEmptyValue = (value: FieldValue): value is null | "" | [] =>
  value === null || value === "" || (Array.isArray(value) && value.length === 0);

/**
 * `value` of a Field of `datatype` as a Book shows it, a series-like one with its `index`; null
 * when it is empty (null, "", [], a rating of 0 stars) or the datatype is never shown.
 */
export function shownValue(datatype: string, value: FieldValue, index?: number): ShownValue | null {
  const display = displayOf(datatype);
  if (display === null || isEmptyValue(value)) return null;
  const text = display.text(value, index);
  if (text === null) return null;
  return { text, value: display.valueIsText ? text : value };
}

/**
 * What a structured result carries for `value`: the shown value, null for one the table counts as
 * none (a rating of 0 stars), and an empty one in Calibre's form.
 */
export function wireValue(datatype: string, value: FieldValue, index?: number): FieldValue {
  const shown = shownValue(datatype, value, index);
  if (shown !== null) return shown.value;
  return isEmptyValue(value) ? value : null;
}

// The human picks an enumeration value from their own list, so it is never text from outside the Library.
const isOutsideText = (datatype: string): boolean => datatype !== "enumeration";

/** Whether `value` of a Field of `datatype` holds text from outside the Library that is long, each value on its own (#630). */
export function holdsLongValue(datatype: string, value: FieldValue): boolean {
  if (!isOutsideText(datatype)) return false;
  if (typeof value === "string") return isLongValue(value);
  return Array.isArray(value) && value.some(isLongValue);
}

/** `value` of a Field of `datatype` with each string from outside the Library put through `show`, a list one by one. */
export function mapOutsideText(datatype: string, value: FieldValue, show: (text: string) => string): FieldValue {
  if (!isOutsideText(datatype)) return value;
  if (typeof value === "string") return show(value);
  return Array.isArray(value) ? value.map((text) => show(text)) : value;
}
