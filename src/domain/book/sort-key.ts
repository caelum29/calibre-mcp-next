// The value a page of Books is sorted by, as each Book shows it (#391): one rule per Calibre
// datatype, standard Fields by their lookup name where two share a datatype. Text and wire read
// it, so a new Sort only adds its Fields here. Pure.
import { cut, oneLine } from "../kernel/one-line.js";
import type { CustomField, FieldValue } from "./book.js";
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
type CalibreDatatype = (typeof CALIBRE_DATATYPES)[number];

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

/** A value that is there: Calibre writes an empty Field as null, "" or []. */
type Present = Exclude<FieldValue, null>;

/** How one kind of Field shows its value (RULES holds null instead for a Field the Book line already shows). */
interface SortKeyRule {
  show: (value: Present, index: number | undefined) => string;
  /** The words a Book with no value shows. */
  none: string;
  /** The word before the key in the Book's line, for a key that does not say which date it is. */
  label?: string;
}

/** Longest key a Book shows: a page of 50 stays inside the result budget (ADR-0010). */
const MAX_KEY_CHARS = 100;

const raw = (value: Present): string => (Array.isArray(value) ? value.join(", ") : String(value));

const day: SortKeyRule = { show: (value) => calendarDay(String(value)), none: "no date" };
const instant = (label: string): SortKeyRule => ({ show: raw, none: "no date", label });
const asIs: SortKeyRule = { show: raw, none: "no value" };

// Every datatype and named Field needs a rule: a new one fails typecheck until it has one.
const RULES: Record<CalibreDatatype | NamedField, SortKeyRule | null> = {
  pubdate: day,
  timestamp: instant("added"),
  last_modified: instant("modified"),
  authors: null,
  title: null,
  datetime: day,
  // Calibre keeps an unrated Book's rating as 0 stars.
  rating: { show: (stars) => (stars === 0 ? "not rated" : `${raw(stars)} of 5 stars`), none: "not rated" },
  series: { show: (name, index) => (index === undefined ? raw(name) : `${raw(name)} #${index}`), none: "no series" },
  bool: { show: (value) => (value === true ? "yes" : "no"), none: "no value" },
  int: asIs,
  float: asIs,
  text: asIs,
  comments: asIs,
  enumeration: asIs,
  composite: asIs,
};

const isNamed = (key: string): key is NamedField => NAMED_FIELDS.some((named) => named === key);
const isDatatype = (datatype: string): datatype is CalibreDatatype => CALIBRE_DATATYPES.some((d) => d === datatype);

/** The rule for a Field: by its lookup name when it has one of its own, else by its datatype. */
function ruleFor(field: SortField): SortKeyRule | null {
  if (isNamed(field.key)) return RULES[field.key];
  return isDatatype(field.datatype) ? RULES[field.datatype] : asIs;
}

const isEmpty = (value: FieldValue): value is null | "" | [] =>
  value === null || value === "" || (Array.isArray(value) && value.length === 0);

/** The key a Book shows for `field`; null when its Book line already shows the value. */
export function sortKeyOf(field: SortField, value: SortValue): SortKey | null {
  const rule = ruleFor(field);
  if (rule === null) return null;
  if (isEmpty(value.value)) return { key: rule.none };
  const key = cut(oneLine(rule.show(value.value, value.index)), MAX_KEY_CHARS);
  return rule.label === undefined ? { key } : { key, label: rule.label };
}
