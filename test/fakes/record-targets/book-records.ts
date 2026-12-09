// Record targets of the Book records capability: a search, the Book summaries and one Book.
import { BOOK_IDS, LIBRARY, q, search } from "./shared.js";

/** The template search Calibre answers with 400 (#54). */
export const TEMPLATE_SEARCH = `/ajax/search/${LIBRARY}?query=${q('template:"{title}#@#:t:Pride"')}&num=20`;

/**
 * `calibre_find_books` sorted by a Calibre Field (#392), as the adapter sends each Sort: a date, a
 * rating, a series, a custom date and a custom number, ties by title, and a Field Calibre lacks (404).
 */
export const SORT_TARGETS: readonly string[] = [
  `/ajax/search/${LIBRARY}?num=20&sort=pubdate,title&sort_order=desc,asc`,
  `/ajax/search/${LIBRARY}?num=20&sort=rating,title&sort_order=desc,asc`,
  `/ajax/search/${LIBRARY}?num=20&sort=series,title&sort_order=asc,asc`,
  `/ajax/search/${LIBRARY}?num=20&sort=${q("#read")},title&sort_order=asc,asc`,
  `/ajax/search/${LIBRARY}?num=20&sort=${q("#progress")},title&sort_order=asc,asc`,
  `/ajax/search/${LIBRARY}?num=20&sort=nosuch,title&sort_order=asc,asc`,
];

/** What the Book records capability reads. */
export const BOOK_RECORD_OPEN_TARGETS: readonly string[] = [
  `/ajax/search/${LIBRARY}?num=100`,
  `/ajax/search/${LIBRARY}?query=${q("tags:detective")}&num=100`,
  `/ajax/search/${LIBRARY}?query=${q('series:"=Sherlock Holmes"')}&num=100`,
  `/ajax/search/${LIBRARY}?query=${q("title:nosuchbook")}&num=100`,
  // calibre_find_books (#17): a second page and two malformed expressions. Calibre 9.19 searches an
  // unmatched quote literally (200, no hits) and answers an unbalanced paren with 500 and no body.
  `/ajax/search/${LIBRARY}?query=${q("tags:detective")}&num=1&offset=1`,
  `/ajax/search/${LIBRARY}?query=${q('tags:"detective')}&num=20`,
  `/ajax/search/${LIBRARY}?query=${q("(tags:detective")}&num=20`,
  // #54: the one expression Calibre 9.19 answers with 400 (TemplatesNotAllowed), and its refusal text.
  TEMPLATE_SEARCH,
  `/ajax/books/${LIBRARY}?ids=3,10`,
  `/ajax/books/${LIBRARY}?ids=${BOOK_IDS.join(",")}`,
  ...BOOK_IDS.map((id) => `/ajax/book/${id}/${LIBRARY}`),
  // calibre_get_book (#18): a Book found by its uuid (Book 3).
  `/ajax/search/${LIBRARY}?query=${q('uuid:"=7daa1264-a587-4de8-9f94-0939b63d9890"')}&num=1`,
  `/ajax/book/99/${LIBRARY}`,
  "/ajax/search/nolib?num=1",
  // #177: newest added first, and the Books without a cover
  `/ajax/search/${LIBRARY}?num=20&sort=timestamp&sort_order=desc`,
  search("cover:false"),
  ...SORT_TARGETS,
];
