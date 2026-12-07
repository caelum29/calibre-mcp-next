// The value a page of Books is sorted by, as each Book shows it (#391): the value shows by the
// display table (field-display.ts), as calibre_get_book shows it (#429); the sort key adds only its
// own words for no value, a label for the dates Calibre stamps and its cut. Text and wire read it. Pure.
import { cut, oneLine } from "../kernel/one-line.js";
import type { CustomField } from "./book.js";
import { isCalibreDatatype, isShown, shownValue, type CalibreDatatype } from "./field-display.js";

/** Standard Fields shown by their lookup name: dates that share `datetime`, and those a Book line shows. */
const NAMED_FIELDS = ["pubdate", "timestamp", "last_modified", "authors", "title"] as const;
type NamedField = (typeof NAMED_FIELDS)[number];

/** A Field a page is sorted by: its lookup name (`pubdate`, `#shelf`) and Calibre's datatype for it. */
export interface SortField {
  key: string;
  datatype: string;
}

/** A Field's value in one Book, as a custom column holds it: Calibre's JSON value and a series' number. */
export type SortValue = Pick<CustomField, "value" | "index">;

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
  comments: "no value", // never shown: a long-text column gives no sort key
  enumeration: "no value",
  composite: "no value",
};

/** The words for no value of `datatype`; one Calibre may add later says no value. */
const noneOf = (datatype: string): string => (isCalibreDatatype(datatype) ? NONE[datatype] : "no value");

/**
 * A date Calibre stamps itself is a moment in time (GLOSSARY, Field), not a day: it shows by the
 * `text` row, as Calibre stores it, and its label says which date it is.
 */
const instant = (label: string): SortKeyRule => ({ row: "text", none: NONE.datetime, label });

// null: the Book line already shows the value.
const NAMED: Record<NamedField, SortKeyRule | null> = {
  pubdate: { row: "datetime", none: NONE.datetime },
  timestamp: instant("added"),
  last_modified: instant("modified"),
  authors: null,
  title: null,
};

const isNamed = (key: string): key is NamedField => NAMED_FIELDS.some((named) => named === key);

/** The rule for a Field: by its lookup name when it has one of its own, else by its datatype. */
function ruleFor(field: SortField): SortKeyRule | null {
  if (isNamed(field.key)) return NAMED[field.key];
  if (!isShown(field.datatype)) return null;
  return { row: field.datatype, none: noneOf(field.datatype) };
}

/** The key a Book shows for `field`; null when its Book line already shows the value, or none ever does. */
export function sortKeyOf(field: SortField, value: SortValue): SortKey | null {
  const rule = ruleFor(field);
  if (rule === null) return null;
  const shown = shownValue(rule.row, value.value, value.index);
  if (shown === null) return { key: rule.none };
  const key = cut(oneLine(shown.text), MAX_KEY_CHARS);
  return rule.label === undefined ? { key } : { key, label: rule.label };
}
