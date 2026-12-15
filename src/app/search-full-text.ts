// Use-case: Calibre full-text search over one Library. One `/fts/search` ranks the matching Books;
// then snippets are fetched one shown Book at a time (Calibre holds the Library's lock while it
// builds them) and their highlights repaired (calibre-mcp #308). Snippets are a nicety on top of
// the matches: the first snippet failure stops the loop and keeps the matches. `within` goes to
// Calibre as the search's restriction (#467), rewritten as every Search expression is (#468,
// ADR-0042), with its Search hints; only no match costs one count of the Books it selects, and only
// a word no standard term explains costs a read of the Library's terms. Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { ErrorCode } from "../domain/kernel/error-codes.js";
import { searchHintsOf } from "../domain/book/search-hints-of.js";
import { sentExpression } from "../domain/book/sent-expression.js";
import { repairSnippets } from "../domain/full-text/fts-highlight.js";
import type { FullTextHit, FullTextHits } from "../domain/full-text/full-text-hits.js";
import { CALIBRE_HIGHLIGHT, type InvalidWithin } from "../domain/full-text/full-text-matches.js";
import type { BookSummary } from "../domain/book/book.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Stemmer } from "./ports/matching.js";
import type { Clock } from "./ports/runtime.js";

type SearchFullTextServer = Pick<ContentServer, "ftsSearch" | "ftsSnippets" | "search" | "searchTerms">;

export interface SearchFullTextPorts {
  server: SearchFullTextServer;
  libraries: LibraryResolver;
  stemmer: Stemmer;
  /** Starts the time budget of a page's snippets. */
  clock: Pick<Clock, "now">;
}

export interface SearchFullTextRequest {
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  /** FTS5 query, sent to Calibre unchanged; omitted or blank with a `cursor` = the cursor's. */
  query?: string | undefined;
  /** Calibre Search expression that limits the Books searched; omitted or blank = every Book. */
  within?: string | undefined;
  /** How many of the best-matching Books to give, with snippets; 0 = only the count. */
  limit: number;
  /** The `nextCursor` of the previous page of this search. */
  cursor?: string | undefined;
}

export type SearchFullTextError = ContentServerError | LibraryNotFound | InLibrary<ContentServerError | InvalidWithin>;

/** One full-text search: the Library it runs in, its query and the expression that limits it. */
interface FtsQuery {
  libraryId: string;
  query: string;
  within?: string;
}

/** The best `limit` Books matching `query`, with their repaired snippets, and the total. */
export async function searchFullText(
  ports: SearchFullTextPorts,
  request: SearchFullTextRequest,
): Promise<Result<FullTextHits, SearchFullTextError>> {
  const library = await ports.libraries.resolve({ requested: request.library, purpose: "read" });
  if (!library.ok) return library;
  // a blank `within` limits nothing
  const within = request.within?.trim() ? request.within : undefined;
  const search = { libraryId: library.value, query: request.query ?? "", ...(within !== undefined && { within }) };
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
  const matches = await ports.server.ftsSearch(search.libraryId, search.query, restrictionOf(search));
  if (!matches.ok) {
    // Calibre was sent the expanded form; the model is told what it wrote
    return matches.error.code === "invalid_input"
      ? err({ ...matches.error, within: search.within ?? matches.error.within })
      : matches;
  }
  const { books, indexing } = matches.value;
  const hits = await withSnippets(ports, search, books.slice(0, limit));
  if (!hits.ok) return hits;
  const withinSelects = books.length === 0 ? await selectedByWithin(ports.server, search) : undefined;
  // The hints judge `within` by the Books it selects: any match means it selected some.
  const checked = await checkedWithin(ports.server, search, withinSelects ?? books.length);
  return ok({
    ...search,
    ...checked,
    ...(withinSelects !== undefined && { withinSelects }),
    total: books.length,
    books: hits.value.books,
    indexing,
    snippetsStoppedBy: hits.value.stop,
  });
}

/**
 * How many Books `within` selects, which tells an expression that selects none from Books that do not
 * match; undefined without one, or when the count fails: the empty result still stands.
 */
async function selectedByWithin(server: SearchFullTextServer, search: FtsQuery): Promise<number | undefined> {
  const restriction = restrictionOf(search);
  if (restriction === undefined) return undefined;
  const counted = await server.search(search.libraryId, restriction, { offset: 0, limit: 0 });
  return counted.ok ? counted.value.total : undefined;
}

/** The expression Calibre gets for `within`; the result keeps it as the model wrote it. */
function restrictionOf({ within }: FtsQuery): string | undefined {
  return within === undefined ? undefined : sentExpression(within).query;
}

/**
 * `within` as sent when a rewrite changed it, and its Search hints, for `within` that selected
 * `selected` Books; nothing without one. Filler words are no hint here: the full-text query carries
 * the topic. A failed read of the Library's terms costs the hints, not the result.
 */
async function checkedWithin(
  server: SearchFullTextServer,
  search: FtsQuery,
  selected: number,
): Promise<Pick<FullTextHits, "sentWithin" | "hints">> {
  const { libraryId, within } = search;
  if (within === undefined) return {};
  const sent = sentExpression(within);
  const hints = await searchHintsOf(server, { libraryId, query: within, total: selected }, { fillerWords: false });
  return { sentWithin: sent.rewritten ? sent.query : null, hints };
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
