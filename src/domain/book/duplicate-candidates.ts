// The candidate Books of the add-time duplicate check: every hit of each search, so a copy is found
// wherever it sorts, and each Book read once, in batches (#809). The reads come from the use-case.
import type { ContentServerError } from "../content-server/content-server-error.js";
import { ok, type Result } from "../kernel/result.js";
import type { BookSummaryRecord } from "./book.js";
import { candidateOf } from "./duplicate-check.js";
import type { CandidateBook } from "./normalize.js";
import type { PageRequest, SearchPage } from "./search.js";

/** The reads of the Library the candidates come through. */
export interface CandidateCalls {
  search: (query: string, page: PageRequest) => Promise<Result<SearchPage, ContentServerError>>;
  /** The Books of `ids` that exist. */
  summaries: (ids: readonly number[]) => Promise<Result<BookSummaryRecord[], ContentServerError>>;
}

/** Hits asked for first: a real duplicate of one title is a handful of Books at most. */
const FIRST_SEARCH_PAGE = 100;
/** Ids per Book summaries read: keeps each request's URL short. */
const SUMMARY_BATCH = 100;

/** Every Book the search finds: the copy of a short title such as "Go" may sort after any page. */
async function everyHit(query: string, calls: CandidateCalls): Promise<Result<number[], ContentServerError>> {
  const first = await calls.search(query, { offset: 0, limit: FIRST_SEARCH_PAGE });
  if (!first.ok) return first;
  const { total, bookIds } = first.value;
  if (bookIds.length >= total) return ok(bookIds);
  const rest = await calls.search(query, { offset: bookIds.length, limit: total - bookIds.length });
  return rest.ok ? ok([...bookIds, ...rest.value.bookIds]) : rest;
}

/** The Books the searches find, each once. */
export async function searchedCandidates(
  queries: readonly string[],
  calls: CandidateCalls,
): Promise<Result<CandidateBook[], ContentServerError>> {
  const found = new Set<number>();
  for (const query of queries) {
    const hits = await everyHit(query, calls);
    if (!hits.ok) return hits;
    for (const id of hits.value) found.add(id);
  }
  const ids = [...found];
  const books: CandidateBook[] = [];
  for (let at = 0; at < ids.length; at += SUMMARY_BATCH) {
    // Sequential on purpose: one request at a time on the Content Server.
    const batch = await calls.summaries(ids.slice(at, at + SUMMARY_BATCH));
    if (!batch.ok) return batch;
    books.push(...batch.value.map((book) => candidateOf(book)));
  }
  return ok(books);
}
