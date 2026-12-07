// The Sort of a Book search (GLOSSARY: Sort, #392): Calibre lookup names, as a query names them,
// comma-separated, each with a leading `-` when descending, at most 3; `title` and `newest` are the
// shortcuts of #179. Which Fields exist is Calibre's to say: an unknown one comes back from it. Pure.
import { oneLine } from "../kernel/one-line.js";
import { err, ok, type Result } from "../kernel/result.js";
import { BOOK_SORTS, type BookSort } from "./search.js";
import { STANDARD_FIELDS } from "./standard-fields.js";

/** One Field a Sort orders by, by its lookup name (`pubdate`, `#read`). */
export interface SortTerm {
  field: string;
  descending: boolean;
}

/** Most Fields one Sort names: a page needs no deeper tie-breaks than that. */
export const MAX_SORT_FIELDS = 3;

/** A `sort` the parser refuses before any request. */
export interface MalformedSort {
  code: "invalid_input";
  reason: "empty_field" | "too_many_fields";
  sort: string;
}

/** A Sort that names a Field Calibre cannot sort by: its 404 `"<x> is not a valid sort field"`. */
export interface UnknownSortField {
  code: "invalid_input";
  reason: "unknown_field";
  sort: string;
}

export type InvalidSort = MalformedSort | UnknownSortField;

const TITLE: SortTerm = { field: "title", descending: false };

/** A shortcut (#179): the Fields it sorts by, and how a page's summary line names its order. */
interface Shortcut {
  terms: readonly SortTerm[];
  order: string;
}

/**
 * The shortcuts, keyed by BOOK_SORTS. `newest` sorts as it did before #392, with no title tie-break:
 * Books added in the same second keep Calibre's order of ids (#177), so its Cursors and pages stay as
 * they were. `title` is Calibre's default order, which the summary line does not name.
 */
const SHORTCUTS: ReadonlyMap<BookSort, Shortcut> = new Map([
  [BOOK_SORTS[0], { terms: [TITLE], order: "" }],
  [BOOK_SORTS[1], { terms: [{ field: "timestamp", descending: true }], order: ", newest added first" }],
]);

/** One Field as written: a leading `-` for descending, spaces around the name dropped. */
function termOf(written: string): SortTerm {
  const trimmed = written.trim();
  const descending = trimmed.startsWith("-");
  return { field: (descending ? trimmed.slice(1) : trimmed).trim(), descending };
}

const writtenOf = (term: SortTerm): string => `${term.descending ? "-" : ""}${term.field}`;

/**
 * The Sort a `sort` parameter names, in its parsed form: each Field trimmed, so `"-pubdate, title"`
 * and `"-pubdate,title"` are one Sort, which a Cursor keeps and compares.
 */
export function parseSort(text: string): Result<BookSort, MalformedSort> {
  const terms = text.split(",").map(termOf);
  if (terms.some((term) => term.field === "")) return err({ code: "invalid_input", reason: "empty_field", sort: text });
  if (terms.length > MAX_SORT_FIELDS) return err({ code: "invalid_input", reason: "too_many_fields", sort: text });
  return ok(terms.map(writtenOf).join(","));
}

const namesTitle = (terms: readonly SortTerm[]): boolean => terms.some((term) => term.field.toLowerCase() === "title");

/**
 * What Calibre sorts a parsed Sort by, in order. Ties are listed by title when the Sort does not name
 * it, so a page in a Sort is stable: Calibre alone keeps them in id order.
 */
export function sortTerms(sort: BookSort): readonly SortTerm[] {
  const shortcut = SHORTCUTS.get(sort);
  if (shortcut !== undefined) return shortcut.terms;
  const terms = sort.split(",").map(termOf);
  return namesTitle(terms) ? terms : [...terms, TITLE];
}

/** How a page's summary line names its order: a shortcut's words, else the Sort as given. */
export function describeSortOrder(sort: BookSort): string {
  return SHORTCUTS.get(sort)?.order ?? `, sorted by ${oneLine(sort)}`;
}

/** The Fields Calibre sorts by that need no `#`, as the error for an unknown Field lists them. */
const SORTABLE_FIELDS_TEXT = STANDARD_FIELDS.filter((field) => field.unnamed !== true)
  .map((field) => (field.meaning === undefined ? field.key : `${field.key} (${field.meaning})`))
  .join(", ");

const EXAMPLES = '"-pubdate" (newest published first) or "series,-rating"';

/** What the model reads when calibre_find_books refused a `sort`: why, and how to write one. */
export function describeInvalidSort(error: InvalidSort): string {
  const sort = oneLine(error.sort);
  switch (error.reason) {
    case "empty_field":
      return `The sort "${sort}" has an empty Field. Write Calibre lookup names separated by commas, each with a leading - to sort descending: ${EXAMPLES}.`;
    case "too_many_fields":
      return `The sort "${sort}" names more than ${MAX_SORT_FIELDS} Fields. Keep the ${MAX_SORT_FIELDS} that matter most, e.g. ${EXAMPLES}.`;
    case "unknown_field":
      return `Calibre cannot sort by "${sort}": it names a Field this Library does not have. Standard Fields: ${SORTABLE_FIELDS_TEXT}. A custom column is written #name, as calibre_list_libraries lists them. A leading - sorts descending.`;
  }
}
