// The Search hints of an expression sent to Calibre (ADR-0042), with the one read of the Library's
// search terms they may cost: every use-case that takes a Search expression gets its hints here
// (#635). A domain service, since use-cases never call each other (ADR-0019).
import type { Result } from "../kernel/result.js";
import { needsLibraryTerms, searchHints } from "./search-hints.js";

/** The read a hint may cost; the Content Server port has it. */
export interface SearchTermsSource {
  searchTerms(libraryId: string): Promise<Result<string[], unknown>>;
}

/**
 * The Search hints of an expression that found `total` Books, as `searchHints` words them. The search terms are read only for a
 * word no standard term explains, and a failed read costs that hint, not the call.
 */
export async function searchHintsOf(
  server: SearchTermsSource,
  { libraryId, query, total }: { libraryId: string; query: string; total: number },
  options?: { fillerWords?: boolean },
): Promise<string[]> {
  const terms = needsLibraryTerms(query) ? await server.searchTerms(libraryId) : undefined;
  return searchHints({ query, total }, terms?.ok ? terms.value : undefined, options);
}
