// The Library searches that find a Book's Duplicates (#492): the add-time ones (ISBN in both forms,
// title words, main title) and one for the bare work title. Pure.
import { duplicateQueries, titleQuery } from "../book/duplicate-check.js";
import { toIsbn13 } from "../book/isbn.js";
import type { CandidateBook } from "../book/normalize.js";
import { workTitle } from "./duplicates.js";

/** The Calibre search expressions whose hits are the Book's candidates. */
export function duplicateSearches(book: CandidateBook): string[] {
  const { title, authors, identifiers } = book;
  const isbn = toIsbn13(identifiers.isbn ?? "") || undefined;
  // The add-time searches miss a copy whose title lacks this one's edition, year or leading article.
  const bare = titleQuery(workTitle(book));
  const queries = duplicateQueries({ title, authors, ...(isbn !== undefined && { isbn }) });
  return [...new Set(bare === undefined ? queries : [...queries, bare])];
}
