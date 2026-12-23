// The Library searches that find a Book's Duplicates (#492): the add-time ones (ISBN in both forms,
// title words, main title) and one for the bare work title. Pure.
import { duplicateQueries, exactTitleQuery, searchKey } from "../book/duplicate-check.js";
import { toIsbn13 } from "../book/isbn.js";
import type { CandidateBook } from "../book/normalize.js";
import { workTitle } from "./duplicates.js";

/** The Calibre search expressions whose hits are the Book's candidates. */
export function duplicateSearches(book: CandidateBook): string[] {
  const { title, authors, identifiers } = book;
  const isbn = toIsbn13(identifiers.isbn ?? "") || undefined;
  const addTime = duplicateQueries({ title, authors, ...(isbn !== undefined && { isbn }) });
  // The add-time ones leave the bare title out when another of them finds every Book it would; here it
  // is always sent.
  const bare = exactTitleQuery(workTitle(book));
  const queries = bare === undefined ? addTime : [...addTime, bare];
  const keys = queries.map(searchKey);
  return queries.filter((_, at) => keys.indexOf(keys[at] ?? "") === at);
}
