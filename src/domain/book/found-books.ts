// One page of a Book search, as `calibre_find_books` reports it. Pure: the use-case in
// app/find-books.ts gathers the facts. The tool maps it to its structuredContent.
import type { Book, BookSummary } from "./book.js";
import { oneLine } from "../kernel/one-line.js";
import { sendsBothForms } from "./isbn-search.js";
import type { BookSort } from "./search.js";

/** A Book of the page: its summary and when it was added, which a newest-first page shows (#179). */
export interface FoundBook extends BookSummary, Pick<Book, "added"> {}

export type FoundBooks = {
  libraryId: string;
  /** The Calibre search expression as given; empty matches every Book. */
  query: string;
  /** The order of the Books: Calibre's by title, or newest added first. */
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

/** Why a cursor was refused: `unreadable` = not one this server issued, `other_search` = it continues another. */
export interface InvalidCursor {
  code: "invalid_cursor";
  reason: "unreadable" | "other_search";
}

export function describeInvalidCursor(error: InvalidCursor): string {
  return error.reason === "unreadable"
    ? "This cursor was not issued by this server, or by an older version of it. Pass the cursor exactly as the last result gave it, or search again without one."
    : "This cursor continues a different search (another query, sort or library_id). Pass only the cursor, or the same query, sort and library_id it came from, or search again without one.";
}

/**
 * Longest title and author list a line shows, so a page at the tool's largest limit stays inside
 * the result budget (ADR-0010). The parity check compares long values on a prefix.
 */
const MAX_TITLE_CHARS = 150;
const MAX_AUTHORS_CHARS = 100;

const plural = (n: number): string => `${n} ${n === 1 ? "Book" : "Books"}`;

const cut = (value: string, max: number): string => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

/** One Book's line; a newest-first page ends it with when the Book was added, to check "last week" by. */
function bookLine(book: FoundBook, sort: BookSort): string {
  const authors = book.authors.length > 0 ? ` — ${cut(oneLine(book.authors.join(", ")), MAX_AUTHORS_CHARS)}` : "";
  const added = sort === "newest" ? ` — added ${oneLine(book.added)}` : "";
  return `- Book ${book.id}: ${cut(oneLine(book.title), MAX_TITLE_CHARS)}${authors}${added}`;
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
  const order = found.sort === "newest" ? ", newest added first" : "";
  const lines = [
    `Showing ${books.length} of ${plural(total)}${search}${order} (${where}):`,
    ...books.map((book) => bookLine(book, found.sort)),
  ];
  lines.push(found.nextCursor === null ? "This is the last page." : `Next: cursor ${found.nextCursor}`);
  return lines;
}

/** RED stub (#385). */
export const FOUND_BOOKS_LIMIT = { max: Number.NaN, default: Number.NaN };
