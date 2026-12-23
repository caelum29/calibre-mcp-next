// The Duplicates of some Books found by searching the Library (#492, Spec #483 Q4c), for a Library too
// large to read whole. Pure: the searches and reads run through the calls the use-case gives.
import { searchKey } from "../book/duplicate-check.js";
import type { BookSummaryRecord } from "../book/book.js";
import type { SearchPage } from "../book/search.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import { ok, type Result } from "../kernel/result.js";
import { summaryCandidate } from "./duplicate-report.js";
import { duplicateSearches } from "./duplicate-searches.js";
import { duplicateReason } from "./duplicates.js";

/** The reads of the Library the search goes through. */
export interface ComponentCalls {
  hitsOf: (query: string) => Promise<Result<SearchPage, ContentServerError>>;
  /** The Books of `ids` that exist. */
  summariesOf: (ids: readonly number[]) => Promise<Result<BookSummaryRecord[], ContentServerError>>;
}

/** What one run has read so far: each Book once, each search sent once. */
interface Seen {
  books: Map<number, BookSummaryRecord>;
  hitsByQuery: Map<string, number[]>;
}

/**
 * The given Books and every Book linked to one of them by the Duplicate rule, directly or through
 * another: what a Duplicate group of theirs can be made of. Each linked Book is searched from too,
 * since a group may reach a Book only through a copy.
 */
export async function duplicateComponents(
  books: readonly BookSummaryRecord[],
  calls: ComponentCalls,
): Promise<Result<BookSummaryRecord[], ContentServerError>> {
  const seen: Seen = { books: new Map(books.map((book) => [book.id, book])), hitsByQuery: new Map() };
  const linked = new Map(seen.books);
  // A Map is walked in insertion order, Books added during the walk included.
  for (const book of linked.values()) {
    const found = await candidatesOf(book, seen, calls);
    if (!found.ok) return found;
    const from = summaryCandidate(book);
    for (const other of found.value) {
      if (!linked.has(other.id) && duplicateReason(from, summaryCandidate(other))) linked.set(other.id, other);
    }
  }
  return ok([...linked.values()]);
}

/** The Books the searches of one Book find. */
async function candidatesOf(
  book: BookSummaryRecord,
  seen: Seen,
  calls: ComponentCalls,
): Promise<Result<BookSummaryRecord[], ContentServerError>> {
  const hits = new Set<number>();
  for (const query of duplicateSearches(summaryCandidate(book))) {
    const key = searchKey(query);
    let ids = seen.hitsByQuery.get(key);
    if (ids === undefined) {
      const page = await calls.hitsOf(query);
      if (!page.ok) return page;
      ids = page.value.bookIds;
      seen.hitsByQuery.set(key, ids);
    }
    for (const id of ids) hits.add(id);
  }
  const unread = await calls.summariesOf([...hits].filter((id) => !seen.books.has(id)));
  if (!unread.ok) return unread;
  for (const other of unread.value) seen.books.set(other.id, other);
  return ok([...hits].flatMap((id) => seen.books.get(id) ?? []));
}
