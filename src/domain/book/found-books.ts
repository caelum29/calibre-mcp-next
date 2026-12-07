// One page of a Book search, as `calibre_find_books` reports it. Pure: the use-case in
// app/find-books.ts gathers the facts. The tool maps it to its structuredContent.
import type { Book, BookSnapshot, BookSummary } from "./book.js";
import { describeOtherToolCursor, type InvalidCursor } from "../kernel/cursor.js";
import { oneLine } from "../kernel/one-line.js";
import { bookLine } from "./book-line.js";
import { sendsBothForms } from "./isbn-search.js";
import type { BookSort } from "./search.js";
import { sortTerms } from "./sort.js";
import { sortKeyOf, type SortField, type SortKey, type SortValue } from "./sort-key.js";

/** The Fields of a Book a page can be sorted by, beyond its summary, as the Book summaries read gives them. */
type SortedFields = Pick<
  BookSnapshot,
  "series" | "rating" | "published" | "lastModified" | "customFields" | "publisher" | "tags" | "languages"
>;

/**
 * A Book of the page: its summary, when it was added (#179) and the Fields a Sort can show (#392).
 * A Field left out shows as no value.
 */
export interface FoundBook extends BookSummary, Pick<Book, "added">, Partial<SortedFields> {}

export type FoundBooks = {
  libraryId: string;
  /** The Calibre search expression as given; empty matches every Book. */
  query: string;
  /** The order of the Books, as the Sort's parsed form: `title`, `newest`, or Fields (`-pubdate`). */
  sort: BookSort;
  /** How many Books match in all, across every page. */
  total: number;
  /** Position of this page's first Book among all matches, from 0. */
  offset: number;
  books: FoundBook[];
  /** Continues the search at the next page; null on the last page and for a count (limit 0). */
  nextCursor: string | null;
  /** What may be wrong with an expression that matched nothing; null when nothing looks wrong. */
  hint: string | null;
  /** The expression sent to Calibre when it differs from `query`: its ISBNs in both forms (#237). */
  sentQuery: string | null;
};

/**
 * Books a page lists: bookLine's title and author caps keep a page of 50 inside the result budget
 * (ADR-0010); `limit` 0 gives only how many match.
 */
export const FOUND_BOOKS_LIMIT = { max: 50, default: 20, min: 0 } as const;

/** An odd number of `"` not escaped with a backslash: one quote is never closed. */
function hasUnclosedQuote(query: string): boolean {
  return (query.match(/(?<!\\)"/g) ?? []).length % 2 === 1;
}

/**
 * A hint for a search that found no Book. Calibre 9.19 does not refuse an unclosed quote: it
 * searches the rest of the expression literally, so a typo looks like an empty result.
 */
export function searchHint(query: string, total: number): string | null {
  if (total > 0 || !hasUnclosedQuote(query)) return null;
  return `The expression has an unclosed quote ("), so Calibre searched the rest of it literally. Closed at the end, it reads ${oneLine(query)}"`;
}

/** Why calibre_find_books refused a cursor: also `other_search`, a cursor of another search. */
export type InvalidSearchCursor = InvalidCursor<"other_search">;

/** What the model reads when calibre_find_books refused a cursor: why, and how to go on. */
export function describeInvalidCursor(error: InvalidSearchCursor): string {
  switch (error.reason) {
    case "unreadable":
      return "This cursor was not issued by this server, or by an older version of it. Pass the cursor exactly as the last result gave it, or search again without one.";
    case "other_search":
      return "This cursor continues a different search (another query, sort or library_id). Pass only the cursor, or the same query, sort and library_id it came from, or search again without one.";
    case "other_tool":
      return describeOtherToolCursor(error.tool, "calibre_find_books");
  }
}

const plural = (n: number): string => `${n} ${n === 1 ? "Book" : "Books"}`;

/** A standard Field a Book can show a sort key for: Calibre's datatype for it, and its value in a Book. */
interface ShownField {
  datatype: string;
  value: (book: FoundBook) => SortValue;
}

const text = (value: string | string[] | undefined): SortValue => ({ value: value ?? null });

/** The standard Fields a FoundBook carries, by lookup name; a custom column brings its own datatype. */
const STANDARD_FIELDS: ReadonlyMap<string, ShownField> = new Map([
  ["title", { datatype: "text", value: (book: FoundBook) => text(book.title) }],
  ["authors", { datatype: "text", value: (book: FoundBook) => text(book.authors) }],
  ["pubdate", { datatype: "datetime", value: (book: FoundBook) => text(book.published) }],
  ["timestamp", { datatype: "datetime", value: (book: FoundBook) => text(book.added) }],
  ["last_modified", { datatype: "datetime", value: (book: FoundBook) => text(book.lastModified) }],
  ["rating", { datatype: "rating", value: (book: FoundBook) => ({ value: book.rating ?? null }) }],
  [
    "series",
    {
      datatype: "series",
      value: (book: FoundBook): SortValue =>
        book.series === undefined ? { value: null } : { value: book.series.name, index: book.series.index },
    },
  ],
  ["publisher", { datatype: "text", value: (book: FoundBook) => text(book.publisher) }],
  ["tags", { datatype: "text", value: (book: FoundBook) => text(book.tags) }],
  ["languages", { datatype: "text", value: (book: FoundBook) => text(book.languages) }],
]);

/**
 * The first Field of a Sort, as `book` holds it: a standard Field, or a custom column the Book
 * carries with its datatype. Undefined for a Field the Book summaries read does not give (`size`).
 */
function sortedField(book: FoundBook, sort: BookSort): { field: SortField; value: SortValue } | undefined {
  const key = (sortTerms(sort)[0]?.field ?? "").toLowerCase();
  const standard = STANDARD_FIELDS.get(key);
  if (standard !== undefined) return { field: { key, datatype: standard.datatype }, value: standard.value(book) };
  const custom = book.customFields?.find((field) => field.key === key);
  return custom === undefined ? undefined : { field: { key, datatype: custom.datatype }, value: custom };
}

/** The value a Book of a page in `sort` is sorted by, as it shows it; null when there is nothing to add. */
function shownSortKey(book: FoundBook, sort: BookSort): SortKey | null {
  const shown = sortedField(book, sort);
  return shown === undefined ? null : sortKeyOf(shown.field, shown.value);
}

/** How the summary line names a shortcut's order: nothing for Calibre's default, by title. */
const SHORTCUT_ORDERS: ReadonlyMap<BookSort, string> = new Map([
  ["title", ""],
  ["newest", ", newest added first"],
]);

/** How the summary line names a page's order: a shortcut's words, else the Sort as given. */
const orderPhrase = (sort: BookSort): string => SHORTCUT_ORDERS.get(sort) ?? `, sorted by ${oneLine(sort)}`;

/** A Book's sort key on the wire: the same value its line shows (#391). */
export function foundSortKey(book: FoundBook, sort: BookSort): string | null {
  return shownSortKey(book, sort)?.key ?? null;
}

/** A sort key as the text shows it: after its label when it has one (`added 2026-11-26T…`). */
const labelled = (shown: SortKey): string => (shown.label === undefined ? shown.key : `${shown.label} ${shown.key}`);

/** One Book's line, ending with the value it is sorted by (`added …` on a newest-first page, #179). */
function foundBookLine(book: FoundBook, sort: BookSort): string {
  const shown = shownSortKey(book, sort);
  return shown === null ? bookLine(book) : `${bookLine(book)} — ${labelled(shown)}`;
}

/** ` matching <query> in Library <id>`, or ` in Library <id>` for the empty expression. */
function searchPhrase(found: FoundBooks): string {
  const matching = found.query === "" ? "" : ` matching ${oneLine(found.query)}`;
  return `${matching} in Library ${found.libraryId}`;
}

/**
 * The line naming the expression sent to Calibre, when the ISBNs in the query were expanded (#237).
 * It says "both forms" only when one was sent: a `979` ISBN-13 has no ISBN-10.
 */
function sentLine(found: FoundBooks): string[] {
  if (found.sentQuery === null) return [];
  const sent = `Sent to Calibre as ${oneLine(found.sentQuery)}`;
  return [
    sendsBothForms(found.query) ? `${sent}, so an ISBN matches in both forms (ISBN-10 and ISBN-13).` : `${sent}.`,
  ];
}

/**
 * The page as text: a summary line with the total and the offset, the expression sent when it is
 * not the query, one line per Book, then the next cursor when there is one. `limit` tells a count
 * (0) from a page that came back empty.
 */
export function formatFoundBooks(found: FoundBooks, limit: number): string {
  const lines = pageLines(found, limit);
  // Every page starts with its one summary line; the sent expression follows it.
  lines.splice(1, 0, ...sentLine(found));
  return lines.join("\n");
}

function pageLines(found: FoundBooks, limit: number): string[] {
  const { total, offset, books } = found;
  const search = searchPhrase(found);
  if (total === 0) return found.hint === null ? [`0 Books${search}.`] : [`0 Books${search}.`, found.hint];
  if (limit === 0) return [`${plural(total)}${search}. None listed for limit 0: pass a limit above 0 to list them.`];
  if (books.length === 0) {
    return [`No Books from offset ${offset} on: ${plural(total)}${search} in all. Search again without a cursor.`];
  }
  const where = `offset ${offset}, Books ${offset + 1}–${offset + books.length}`;
  const lines = [
    `Showing ${books.length} of ${plural(total)}${search}${orderPhrase(found.sort)} (${where}):`,
    ...books.map((book) => foundBookLine(book, found.sort)),
  ];
  lines.push(found.nextCursor === null ? "This is the last page." : `Next: cursor ${found.nextCursor}`);
  return lines;
}
