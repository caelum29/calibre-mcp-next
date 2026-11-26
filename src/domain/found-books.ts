// One page of a Book search, as `calibre_find_books` reports it. Pure: the use-case in
// app/find-books.ts gathers the facts. Types, not interfaces: this is the tool's structuredContent.
import type { BookSummary } from "./book.js";

export type FoundBooks = {
  libraryId: string;
  /** The Calibre search expression as given; empty matches every Book. */
  query: string;
  /** How many Books match in all, across every page. */
  total: number;
  /** Position of this page's first Book among all matches, from 0. */
  offset: number;
  books: BookSummary[];
  /** Continues the search at the next page; null on the last page and for a count (limit 0). */
  nextCursor: string | null;
};

/** Why a cursor was refused: `unreadable` = not one this server issued, `other_search` = it continues another. */
export interface InvalidCursor {
  code: "invalid_cursor";
  reason: "unreadable" | "other_search";
}

export function describeInvalidCursor(error: InvalidCursor): string {
  return error.reason === "unreadable"
    ? "This cursor was not issued by this server, or by an older version of it. Pass the cursor exactly as the last result gave it, or search again without one."
    : "This cursor continues a different search (another query or library). Pass only the cursor, or the same query and library it came from, or search again without one.";
}

/**
 * Longest title and author list a line shows, so a page at the tool's largest limit stays inside
 * the result budget (ADR-0010). The parity check compares long values on a prefix.
 */
const MAX_TITLE_CHARS = 150;
const MAX_AUTHORS_CHARS = 100;

const plural = (n: number): string => `${n} ${n === 1 ? "Book" : "Books"}`;

/**
 * Metadata is untrusted (it comes from the web and from file names), so a value stays on the line
 * of its label: control and line-separator characters become spaces.
 */
const oneLine = (value: string): string => value.replaceAll(/[\p{Cc}\u2028\u2029]+/gu, " ").trim();

const cut = (value: string, max: number): string => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

function bookLine(book: BookSummary): string {
  const authors = book.authors.length > 0 ? ` — ${cut(oneLine(book.authors.join(", ")), MAX_AUTHORS_CHARS)}` : "";
  return `- Book ${book.id}: ${cut(oneLine(book.title), MAX_TITLE_CHARS)}${authors}`;
}

/** ` matching <query> in Library <id>`, or ` in Library <id>` for the empty expression. */
function searchPhrase(found: FoundBooks): string {
  const matching = found.query === "" ? "" : ` matching ${oneLine(found.query)}`;
  return `${matching} in Library ${found.libraryId}`;
}

/**
 * The page as text: a summary line with the total and the offset, one line per Book, then the next
 * cursor when there is one. `limit` tells a count (0) from a page that came back empty.
 */
export function formatFoundBooks(found: FoundBooks, limit: number): string {
  const { total, offset, books } = found;
  const search = searchPhrase(found);
  if (total === 0) return `0 Books${search}.`;
  if (limit === 0) return `${plural(total)}${search}. None listed for limit 0: pass a limit above 0 to list them.`;
  if (books.length === 0) {
    return `No Books from offset ${offset} on: ${plural(total)}${search} in all. Search again without a cursor.`;
  }
  const where = `offset ${offset}, Books ${offset + 1}–${offset + books.length}`;
  const lines = [`Showing ${books.length} of ${plural(total)}${search} (${where}):`, ...books.map(bookLine)];
  lines.push(found.nextCursor === null ? "This is the last page." : `Next: cursor ${found.nextCursor}`);
  return lines.join("\n");
}
