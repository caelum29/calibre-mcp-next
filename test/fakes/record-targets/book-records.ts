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

/**
 * #570, the forms a folder import's closing line may select the Books it added by, each with `num=0`
 * and with `num=100`. Whether Calibre takes an expression does not depend on `num`, so the two stand
 * for whatever `num` a use-case asks. Calibre 9.20.0 takes `id:>=N`, `id:>N`, a bounded
 * `id:>=N and id:<=M` and a list of ids, and answers the range `id:N..M` with 500 and no body.
 */
export const ID_SEARCH_TARGETS: readonly string[] = [
  "id:>=18",
  "id:>17",
  "id:>=18 and id:<=20",
  "id:3 or id:4",
  "id:18..21",
].flatMap((query) => [0, 100].map((num) => `/ajax/search/${LIBRARY}?query=${q(query)}&num=${num}`));

/**
 * #802, the searches that find a Book's Duplicates: a title with a word, `#` and `+` between two words
 * of Book 16's "Pride & Prejudice: A Novel", and an ISBN in both forms that two Books hold, and one none does.
 */
export const DUPLICATE_SEARCH_TARGETS: readonly string[] = [
  'title:"Pride Prejudice"',
  'title:"Pride # Prejudice"',
  'title:"Pride + Prejudice"',
  "identifiers:isbn:9780141439518 or identifiers:isbn:0141439513",
  "identifiers:isbn:9780306406157 or identifiers:isbn:0306406152",
].map((query) => `/ajax/search/${LIBRARY}?query=${q(query)}&num=100`);

/** What the Book records capability reads. */
export const BOOK_RECORD_OPEN_TARGETS: readonly string[] = [
  `/ajax/search/${LIBRARY}?num=100`,
  // #837: the whole Library in one request, up to the cap of calibre_find_duplicates and calibre_check_metadata
  `/ajax/search/${LIBRARY}?num=2000`,
  `/ajax/search/${LIBRARY}?query=${q("tags:detective")}&num=100`,
  `/ajax/search/${LIBRARY}?query=${q('series:"=Sherlock Holmes"')}&num=100`,
  `/ajax/search/${LIBRARY}?query=${q("title:nosuchbook")}&num=100`,
  // calibre_find_books (#17): a second page and two malformed expressions. Calibre 9.19 searches an
  // unmatched quote literally (200, no hits) and answers an unbalanced paren with 500 and no body (9.22 with a 400, see refused-expressions.ts).
  `/ajax/search/${LIBRARY}?query=${q("tags:detective")}&num=1&offset=1`,
  `/ajax/search/${LIBRARY}?query=${q('tags:"detective')}&num=20`,
  `/ajax/search/${LIBRARY}?query=${q("(tags:detective")}&num=20`,
  // #54: the one expression Calibre 9.19 answers with 400 (TemplatesNotAllowed), and its refusal text.
  TEMPLATE_SEARCH,
  `/ajax/books/${LIBRARY}?ids=3,10`,
  `/ajax/books/${LIBRARY}?ids=${BOOK_IDS.join(",")}`,
  // calibre_merge_books (#493): Book 12 merged into its copy, Book 21
  `/ajax/books/${LIBRARY}?ids=21,12`,
  ...BOOK_IDS.map((id) => `/ajax/book/${id}/${LIBRARY}`),
  // calibre_get_book (#18): a Book found by its uuid (Book 3).
  `/ajax/search/${LIBRARY}?query=${q('uuid:"=7daa1264-a587-4de8-9f94-0939b63d9890"')}&num=1`,
  // A list of uuids is one search (#476): Books 3 and 8, and a uuid no Book has.
  `/ajax/search/${LIBRARY}?query=${q('uuid:"=7daa1264-a587-4de8-9f94-0939b63d9890" or uuid:"=49a35c58-b716-4fa3-b171-8f7e5e1478be" or uuid:"=11111111-2222-4333-8444-555555555555"')}&num=3`,
  `/ajax/book/99/${LIBRARY}`,
  "/ajax/search/nolib?num=1",
  // #177: newest added first, and the Books without a cover
  `/ajax/search/${LIBRARY}?num=20&sort=timestamp&sort_order=desc`,
  search("cover:false"),
  ...SORT_TARGETS,
  ...ID_SEARCH_TARGETS,
  ...DUPLICATE_SEARCH_TARGETS,
];
