// The value a page of Books is sorted by, as each Book shows it (#391): one rule per Calibre
// datatype, standard Fields by their lookup name where two share a datatype. Text and wire read
// it, so a new Sort only adds its Fields here. Pure.
import type { CustomField } from "./book.js";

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

/** The key a Book shows for `field`; null when its Book line already shows the value. */
export function sortKeyOf(field: SortField, value: SortValue): SortKey | null {
  throw new Error(`not implemented: sortKeyOf ${field.key} ${String(value.value)}`);
}
