// The Books a Search expression selects (GLOSSARY: Selection, #918). A domain service, since use-cases
// never call each other (ADR-0019).
import type { ContentServerError } from "../content-server/content-server-error.js";
import type { Result } from "../kernel/result.js";
import type { SearchTermsSource } from "./search-hints-of.js";
import type { PageRequest, SearchPage } from "./search.js";

/** The reads a Selection costs; the Content Server port has them. */
export interface SelectionSearcher extends SearchTermsSource {
  search(libraryId: string, query: string, page: PageRequest): Promise<Result<SearchPage, ContentServerError>>;
}

/** The expression to select by, as the agent wrote it, and the most ids wanted (`EVERY_HIT` for all). */
export interface SelectionQuery {
  libraryId: string;
  query: string;
  cap: number;
}

/** What an expression selects. */
export interface QuerySelection {
  /** The ids of its Books up to the cap, in Calibre's order. */
  bookIds: number[];
  /** How many Books it selects, over the cap too. */
  total: number;
  /** The expression sent to Calibre when a rewrite changed it; null otherwise. */
  sentQuery: string | null;
  /** The Search hints of the expression. */
  hints: string[];
}

/** The Books of `query`, or why Calibre refused it. */
export function selectByQuery(
  _server: SelectionSearcher,
  _selection: SelectionQuery,
): Promise<Result<QuerySelection, ContentServerError>> {
  throw new Error("not implemented");
}
