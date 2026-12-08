// Use-case: Calibre full-text search over one Library. One `/fts/search` ranks the matching Books;
// then snippets are fetched one shown Book at a time (Calibre holds the Library's lock while it
// builds them) and their highlights repaired (calibre-mcp #308). Snippets are a nicety on top of
// the matches: the first snippet failure stops the loop and keeps the matches. Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { ErrorCode } from "../domain/kernel/error-codes.js";
import { repairSnippets } from "../domain/full-text/fts-highlight.js";
import type { FullTextHit, FullTextHits } from "../domain/full-text/full-text-hits.js";
import { CALIBRE_HIGHLIGHT, type InvalidWithin } from "../domain/full-text/full-text-matches.js";
import type { BookSummary } from "../domain/book/book.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { ok, type Result } from "../domain/kernel/result.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Stemmer } from "./ports/matching.js";

export interface SearchFullTextPorts {
  server: ContentServer;
  libraries: LibraryResolver;
  stemmer: Stemmer;
}

export interface SearchFullTextRequest {
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  /** FTS5 query, sent to Calibre unchanged. */
  query: string;
  /** Calibre Search expression that limits the Books searched; omitted or blank = every Book. */
  within?: string | undefined;
  /** How many of the best-matching Books to give, with snippets. */
  limit: number;
}

export type SearchFullTextError = ContentServerError | LibraryNotFound | InLibrary<ContentServerError | InvalidWithin>;

/** One full-text search: the Library it runs in and its query. */
interface FtsQuery {
  libraryId: string;
  query: string;
}

/** The best `limit` Books matching `query`, with their repaired snippets, and the total. */
export async function searchFullText(
  ports: SearchFullTextPorts,
  request: SearchFullTextRequest,
): Promise<Result<FullTextHits, SearchFullTextError>> {
  const library = await ports.libraries.resolve({ requested: request.library, purpose: "read" });
  if (!library.ok) return library;
  const search = { libraryId: library.value, query: request.query };
  return inLibrary(search.libraryId, await hitsIn(ports, search, request.limit));
}

/** searchFullText bound to its ports: what the tool injects (ADR-0021). */
export type SearchFullText = (request: SearchFullTextRequest) => Promise<Result<FullTextHits, SearchFullTextError>>;

/** Binds searchFullText to its ports; the Slice module calls it through provideOverPorts. */
export const createSearchFullText =
  (ports: SearchFullTextPorts): SearchFullText =>
  (request) =>
    searchFullText(ports, request);

/** DI token for {@link SearchFullText}. */
export const SEARCH_FULL_TEXT = Symbol("SearchFullText");

/** The best `limit` matches of `search` in its Library, with their snippets. */
async function hitsIn(
  ports: SearchFullTextPorts,
  search: FtsQuery,
  limit: number,
): Promise<Result<FullTextHits, ContentServerError | InvalidWithin>> {
  const matches = await ports.server.ftsSearch(search.libraryId, search.query);
  if (!matches.ok) return matches;
  const { books, indexing } = matches.value;
  const hits = await withSnippets(ports, search, books.slice(0, limit));
  if (!hits.ok) return hits;
  return ok({ ...search, total: books.length, books: hits.value.books, indexing, snippetsStoppedBy: hits.value.stop });
}

/**
 * Each Book with its snippets, in order. After the first failure the rest get none (null), except
 * that full-text search turning off fails the whole search: the matches would be stale.
 */
async function withSnippets(
  ports: SearchFullTextPorts,
  search: FtsQuery,
  books: BookSummary[],
): Promise<Result<{ books: FullTextHit[]; stop: ErrorCode | null }, ContentServerError>> {
  const hits: FullTextHit[] = [];
  let stop: ErrorCode | null = null;
  for (const book of books) {
    if (stop !== null) {
      hits.push({ ...book, snippets: null });
      continue;
    }
    const snippets: Result<string[], ContentServerError> = await ports.server.ftsSnippets(
      search.libraryId,
      book.id,
      search.query,
    );
    if (!snippets.ok && snippets.error.code === "fts_disabled") return snippets;
    if (!snippets.ok) stop = snippets.error.code;
    hits.push({
      ...book,
      snippets: snippets.ok ? displayedSnippets(search.query, snippets.value, ports.stemmer) : null,
    });
  }
  return ok({ books: hits, stop });
}

/** Repair Calibre's highlights, then show them as `>>match<<`. */
function displayedSnippets(query: string, snippets: string[], stemmer: Stemmer): string[] {
  const repaired = repairSnippets(query, snippets, { ...CALIBRE_HIGHLIGHT, stem: (w) => stemmer.stem(w) });
  return repaired.map((s) => s.replaceAll(CALIBRE_HIGHLIGHT.start, ">>").replaceAll(CALIBRE_HIGHLIGHT.end, "<<"));
}
