// The Library searches that find a Book's Duplicates (#492): the add-time ones (ISBN in both forms,
// title words, main title) and one for the bare work title. Pure.
import { duplicateQueries, exactTitleQuery } from "../book/duplicate-check.js";
import { toIsbn13 } from "../book/isbn.js";
import type { CandidateBook } from "../book/normalize.js";
import { workTitle } from "./duplicates.js";

/**
 * One key for the searches that find the same Books: Calibre matches text whatever its case,
 * punctuation and spacing.
 */
export const searchKey = (query: string): string => query.toLowerCase().replaceAll(/[\s\p{P}]+/gu, "");

/** The Calibre search expressions whose hits are the Book's candidates. */
export function duplicateSearches(book: CandidateBook): string[] {
  const { title, authors, identifiers } = book;
  const isbn = toIsbn13(identifiers.isbn ?? "") || undefined;
  const addTime = duplicateQueries({ title, authors, ...(isbn !== undefined && { isbn }) });
  // The add-time ones miss a copy whose title lacks this one's edition, year or leading article, and
  // drop its symbols, which Calibre does not ignore ("C++").
  const bare = exactTitleQuery(workTitle(book));
  const queries = bare === undefined ? addTime : [...addTime, bare];
  const keys = queries.map(searchKey);
  return queries.filter((_, at) => keys.indexOf(keys[at] ?? "") === at);
}
