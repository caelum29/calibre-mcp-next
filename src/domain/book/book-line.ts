// One Book's line in a list of Books (#385), the same in calibre_find_books and
// calibre_search_full_text: id, title and authors, each value cut to its share of the line. Pure.
import { cut, oneLine } from "../kernel/one-line.js";
import type { BookSummary } from "./book.js";

/**
 * Longest title and author list a line shows, so a page at a tool's largest limit stays inside
 * the result budget (ADR-0010). The parity check compares long values on a prefix.
 */
export const MAX_TITLE_CHARS = 150;
const MAX_AUTHORS_CHARS = 100;

/** `- Book 8: Good Omens — Terry Pratchett, Neil Gaiman`; no authors part for a Book without any. */
export function bookLine(book: BookSummary): string {
  const authors = book.authors.length > 0 ? ` — ${cut(oneLine(book.authors.join(", ")), MAX_AUTHORS_CHARS)}` : "";
  return `- Book ${book.id}: ${cut(oneLine(book.title), MAX_TITLE_CHARS)}${authors}`;
}
