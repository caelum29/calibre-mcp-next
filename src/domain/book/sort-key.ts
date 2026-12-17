// The value a page of Books is sorted by, as each Book shows it (#391): the value shows by the
// display table (field-display.ts), as calibre_get_book shows it (#429); the sort key adds only its
// own words for no value, a label for the dates Calibre stamps and its cut. Text and wire read it. Pure.
import { fencedList, type FenceLongValue } from "../book-text/long-value.js";
import { cut, oneLine } from "../kernel/one-line.js";
import {
  holdsLongValue,
  isCalibreDatatype,
  isShown,
  mapOutsideText,
  shownValue,
  type CalibreDatatype,
} from "./field-display.js";
import { standardField, type FieldReading } from "./standard-fields.js";

/** A Field a page is sorted by: its lookup name (`pubdate`, `#shelf`) and Calibre's datatype for it. */
export interface SortField {
  key: string;
  datatype: string;
}

/** A Field's value in one Book, as a custom column holds it: Calibre's JSON value and a series' number. */
export type SortValue = FieldReading;

/** What a Book shows for the value it is sorted by: the key, and the word before it in the text. */
export interface SortKey {
  key: string;
  label?: string;
}

/** How one kind of Field shows its key. */
interface SortKeyRule {
  /** The display table's row the value shows by (field-display.ts). */
  row: string;
  /** The words a Book with no value shows. */
  none: string;
  /** The word before the key in the Book's line, for a key that does not say which date it is. */
  label?: string;
}

/** Longest key a Book shows: a page of 50 stays inside the result budget (ADR-0010). */
const MAX_KEY_CHARS = 100;

// The words for no value, by datatype: a new datatype fails typecheck until it has them.
const NONE: Record<CalibreDatatype, string> = {
  datetime: "no date",
  rating: "not rated",
  series: "no series",
  bool: "no value",
  int: "no value",
  float: "no value",
  text: "no value",
  comments: "no value", // a long-text column gives no sort key; a Book's Comments excerpt shows it
  enumeration: "no value",
  composite: "no value",
};

/** The words for no value of `datatype`; one Calibre may add later says no value. */
/** What a Book shows where a Field of `datatype` has no value. */
export const noneOf = (datatype: string): string => (isCalibreDatatype(datatype) ? NONE[datatype] : "no value");

/**
 * A date Calibre stamps itself is a moment in time (GLOSSARY, Field), not a day: it shows by the
 * `text` row, as Calibre stores it, and its label says which date it is.
 */
const instant = (label: string): SortKeyRule => ({ row: "text", none: NONE.datetime, label });

/** The rule for a Field: by its lookup name when the standard Fields give it one, else by its datatype. */
function ruleFor(field: SortField): SortKeyRule | null {
  const standard = standardField(field.key);
  if (standard?.inBookLine) return null;
  if (standard?.stamped !== undefined) return instant(standard.stamped);
  if (!isShown(field.datatype)) return null;
  return { row: field.datatype, none: noneOf(field.datatype) };
}

/** A key that holds a long value: each value cut to the key's length on its own and fenced when long (#630). */
function fencedKey(row: string, { value, index }: SortValue, fenceLong: FenceLongValue): string {
  if (Array.isArray(value)) return fencedList(value, MAX_KEY_CHARS, fenceLong);
  const fenced = mapOutsideText(row, value, (text) => fenceLong(text, cut(oneLine(text), MAX_KEY_CHARS)));
  return shownValue(row, fenced, index)?.text ?? "";
}

/**
 * The key a Book shows for `field`; null when its Book line already shows the value, or none ever does.
 * With `fenceLong`, a long value from outside the Library is fenced.
 */
export function sortKeyOf(field: SortField, value: SortValue, fenceLong?: FenceLongValue): SortKey | null {
  const rule = ruleFor(field);
  if (rule === null) return null;
  const shown = shownValue(rule.row, value.value, value.index);
  if (shown === null) return { key: rule.none };
  const key =
    fenceLong !== undefined && holdsLongValue(rule.row, value.value)
      ? fencedKey(rule.row, value, fenceLong)
      : cut(oneLine(shown.text), MAX_KEY_CHARS);
  return rule.label === undefined ? { key } : { key, label: rule.label };
}
