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

/** Longest title and author list a line shows; the parity check compares long values on a prefix. */
const MAX_TITLE_CHARS = 200;
const MAX_AUTHORS_CHARS = 150;

const plural = (n: number): string => `${n} ${n === 1 ? "Book" : "Books"}`;

/**
 * Metadata is untrusted (it comes from the web and from file names), so a field stays on its own
 * line: control and line-separator characters become spaces, and a long value is cut.
 */
function field(value: string, max: number): string {
  const flat = value.replaceAll(/[\p{Cc}\u2028\u2029]+/gu, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function bookLine(book: BookSummary): string {
  const authors = book.authors.length > 0 ? ` — ${field(book.authors.join(", "), MAX_AUTHORS_CHARS)}` : "";
  return `- Book ${book.id}: ${field(book.title, MAX_TITLE_CHARS)}${authors}`;
}

/** `Books matching <query> in Library <id>`, or `Books in Library <id>` for the empty expression. */
function scope(found: FoundBooks): string {
  const matching = found.query === "" ? "" : ` matching ${field(found.query, Number.MAX_SAFE_INTEGER)}`;
  return `${matching} in Library ${found.libraryId}`;
}

/** The page as text: a summary line, one line per Book, then the next cursor when there is one. */
export function formatFoundBooks(found: FoundBooks, limit: number): string {
  const { total, offset, books } = found;
  if (total === 0) return `0 Books${scope(found)}.`;
  if (limit === 0) return `${plural(total)}${scope(found)}. Pass a limit above 0 to list them.`;
  if (books.length === 0) {
    return `No Books from position ${offset + 1} on: ${plural(total)}${scope(found)} in all. Search again without a cursor.`;
  }
  const range = `${offset + 1}–${offset + books.length}`;
  const lines = [`Showing ${books.length} of ${plural(total)}${scope(found)} (${range}):`, ...books.map(bookLine)];
  lines.push(found.nextCursor === null ? "This is the last page." : `Next: cursor ${found.nextCursor}`);
  return lines.join("\n");
}
