// The candidate Books of the add-time duplicate check: every hit of each search, so a copy is found
// wherever it sorts, and each Book read once (#809). The reads come from the use-case.
import type { ContentServerError } from "../content-server/content-server-error.js";
import { ok, type Result } from "../kernel/result.js";
import type { BookSummaryRecord } from "./book.js";
import { candidateOf } from "./duplicate-check.js";
import type { CandidateBook } from "./normalize.js";
import { EVERY_HIT, type PageRequest, type SearchPage } from "./search.js";

/** The reads of the Library the candidates come through. */
export interface CandidateCalls {
  search: (query: string, page: PageRequest) => Promise<Result<SearchPage, ContentServerError>>;
  /** The Books of `ids` that exist. */
  summaries: (ids: readonly number[]) => Promise<Result<BookSummaryRecord[], ContentServerError>>;
}

/** The Books the searches find, each once. */
export async function searchedCandidates(
  queries: readonly string[],
  calls: CandidateCalls,
): Promise<Result<CandidateBook[], ContentServerError>> {
  const found = new Set<number>();
  for (const query of queries) {
    // Every hit: the copy of a short title such as "Go" may sort after any page.
    const hits = await calls.search(query, { offset: 0, limit: EVERY_HIT });
    if (!hits.ok) return hits;
    for (const id of hits.value.bookIds) found.add(id);
  }
  const books = await calls.summaries([...found]);
  return books.ok ? ok(books.value.map((book) => candidateOf(book))) : books;
}
