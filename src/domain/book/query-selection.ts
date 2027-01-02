// The Books a Search expression selects (GLOSSARY: Selection, #918). A domain service, since use-cases
// never call each other (ADR-0019).
import type { ContentServerError } from "../content-server/content-server-error.js";
import { err, ok, type Result } from "../kernel/result.js";
import { searchHintsOf, type SearchTermsSource } from "./search-hints-of.js";
import type { BookSort, PageRequest, SearchPage } from "./search.js";
import { sentExpression } from "./sent-expression.js";

/** The reads a Selection costs; the Content Server port has them. */
export interface SelectionSearcher extends SearchTermsSource {
  search(libraryId: string, query: string, page: PageRequest): Promise<Result<SearchPage, ContentServerError>>;
}

/** The expression to select by, as the agent wrote it, and the most ids wanted (`EVERY_HIT` for all). */
export interface SelectionQuery {
  libraryId: string;
  query: string;
  cap: number;
  /** Omitted = Calibre's default order. */
  sort?: BookSort;
}

/** What an expression selects. */
export interface QuerySelection {
  /** The ids of its Books up to the cap, in the order asked for. */
  bookIds: number[];
  /** How many Books it selects, over the cap too. */
  total: number;
  /** The expression sent to Calibre when a rewrite changed it; null otherwise. */
  sentQuery: string | null;
  /** The Search hints of the expression. */
  hints: string[];
}

/**
 * The Books `query` selects; an empty one selects every Book of the Library, as in Calibre. Calibre gets
 * it rewritten as calibre_find_books sends it (#237, #465, ADR-0042), while the Search hints and a refusal
 * are about the expression the agent wrote.
 */
export async function selectByQuery(
  server: SelectionSearcher,
  { libraryId, query, cap, sort }: SelectionQuery,
): Promise<Result<QuerySelection, ContentServerError>> {
  const sent = sentExpression(query);
  const found = await server.search(libraryId, sent.query, { offset: 0, limit: cap, ...(sort && { sort }) });
  if (!found.ok) return err(found.error.code === "invalid_query" ? { ...found.error, query } : found.error);
  const { bookIds, total } = found.value;
  // A filler-word hint would send the model to a search of Book text, which names no set of Books.
  const hints = await searchHintsOf(server, { libraryId, query, total }, { fillerWords: false });
  return ok({ bookIds, total, sentQuery: sent.rewritten ? sent.query : null, hints });
}
