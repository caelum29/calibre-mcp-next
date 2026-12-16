// One Book's line in a list of Books (#385), the same in calibre_find_books and
// calibre_search_full_text: id, title and authors, each value cut to its share of the line. Pure.
import { fencedList, isLongValue, type FenceLongValue } from "../book-text/long-value.js";
import { cut, oneLine } from "../kernel/one-line.js";
import type { BookSummary } from "./book.js";

/**
 * Longest title and author list a line shows, so a page at a tool's largest limit stays inside
 * the result budget (ADR-0010). The parity check compares long values on a prefix.
 */
export const MAX_TITLE_CHARS = 150;
const MAX_AUTHORS_CHARS = 100;

function authorList(authors: readonly string[], fenceLong?: FenceLongValue): string {
  // the decision is each author's own, so a long joined line of short authors stays bare
  return fenceLong !== undefined && authors.some(isLongValue)
    ? fencedList(authors, MAX_AUTHORS_CHARS, fenceLong)
    : cut(oneLine(authors.join(", ")), MAX_AUTHORS_CHARS);
}

/**
 * `- Book 8: Good Omens — Terry Pratchett, Neil Gaiman`; no authors part for a Book without any.
 * With `fenceLong`, a long title or author is fenced (#630).
 */
export function bookLine(book: BookSummary, fenceLong?: FenceLongValue): string {
  const cutTitle = cut(oneLine(book.title), MAX_TITLE_CHARS);
  const title = fenceLong === undefined ? cutTitle : fenceLong(book.title, cutTitle);
  const authors = book.authors.length > 0 ? ` — ${authorList(book.authors, fenceLong)}` : "";
  return `- Book ${book.id}: ${title}${authors}`;
}
