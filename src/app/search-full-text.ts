// Use-case: Calibre full-text search over one Library, a page at a time (#447). One `/fts/search`
// ranks the matching Books and the page is cut here; a Cursor names where the next one starts. Then
// snippets are fetched for the page's Books only, one at a time, within a time budget (Calibre holds the
// Library's lock while it builds them) and their highlights repaired (calibre-mcp #308). The page's
// publication years come from one summaries read (#976). Years and snippets are niceties on top of the
// matches: the first snippet failure, or the spent budget, stops the loop and keeps them. `within` goes to
// Calibre as the search's restriction (#467), rewritten as every Search expression is (#468,
// ADR-0042), with its Search hints; only no match costs one count of the Books it selects, and only
// a word no standard term explains costs a read of the Library's terms. Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { givenText, type InvalidCursor } from "../domain/kernel/cursor.js";
import { searchHintsOf } from "../domain/book/search-hints-of.js";
import { sentExpression } from "../domain/book/sent-expression.js";
import { repairSnippets } from "../domain/full-text/fts-highlight.js";
import { continueFullTextCursor, nextFullTextCursor } from "../domain/full-text/full-text-cursor.js";
import {
  FULL_TEXT_SNIPPET_BUDGET_MS,
  type FullTextHit,
  type FullTextHits,
  type SnippetsStop,
  withYears,
} from "../domain/full-text/full-text-hits.js";
import { CALIBRE_HIGHLIGHT, type InvalidWithin, type NoFullTextQuery } from "../domain/full-text/full-text-matches.js";
import type { BookSummary } from "../domain/book/book.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Stemmer } from "./ports/matching.js";
import type { Clock } from "./ports/runtime.js";

type SearchFullTextServer = Pick<
  ContentServer,
  "bookSummaries" | "ftsSearch" | "ftsSnippets" | "search" | "searchTerms"
>;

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

export type SearchFullTextError =
  | ContentServerError
  | LibraryNotFound
  | InvalidCursor<"other_search">
  | NoFullTextQuery
  | InLibrary<ContentServerError | InvalidWithin>;

/** One full-text search: the Library it runs in, its query and the expression that limits it. */
interface FtsQuery {
  libraryId: string;
  query: string;
  within?: string;
}

/** Which page of the ranked list a call asks for, and what its Cursor knew of the list. */
interface PageAsked {
  limit: number;
  offset: number;
  /** How many Books matched on the page the Cursor came from; absent without a Cursor. */
  previousTotal?: number;
}

const NO_QUERY: NoFullTextQuery = { code: "invalid_input", reason: "no_query" };

/**
 * One page of the Books matching `query`, with their repaired snippets, and the total. A Cursor
 * continues its own search: its query and `within` stand when the call repeats none.
 */
export async function searchFullText(
  ports: SearchFullTextPorts,
  request: SearchFullTextRequest,
): Promise<Result<FullTextHits, SearchFullTextError>> {
  const position =
    request.cursor === undefined
      ? ok(undefined)
      : continueFullTextCursor(request.cursor, { query: request.query, within: request.within });
  if (!position.ok) return position;
  const held = position.value;
  const query = held?.query ?? givenText(request.query);
  if (query === undefined) return err(NO_QUERY);
  const library = await ports.libraries.resolve({
    requested: request.library,
    boundLibraryId: held?.libraryId,
    purpose: "read",
  });
  // The LibraryResolver answers in its own terms; a Cursor bound elsewhere is another search here.
  if (!library.ok) {
    return library.error.code === "bound_to_other_library"
      ? err({ code: "invalid_cursor", reason: "other_search" })
      : err(library.error);
  }
  // a blank `within` limits nothing
  const within = held ? held.within : givenText(request.within);
  const search = { libraryId: library.value, query, ...(within !== undefined && { within }) };
  const page = { limit: request.limit, offset: held?.offset ?? 0, ...(held && { previousTotal: held.total }) };
  return inLibrary(search.libraryId, await hitsIn(ports, search, page));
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

/** The page of `search` that `asked` names, with its snippets and the Cursor of the page after it. */
async function hitsIn(
  ports: SearchFullTextPorts,
  search: FtsQuery,
  asked: PageAsked,
): Promise<Result<FullTextHits, ContentServerError | InvalidWithin>> {
  const matches = await ports.server.ftsSearch(search.libraryId, search.query, restrictionOf(search));
  if (!matches.ok) {
    // Calibre was sent the expanded form; the model is told what it wrote
    return matches.error.code === "invalid_input"
      ? err({ ...matches.error, within: search.within ?? matches.error.within })
      : matches;
  }
  const { books, indexing } = matches.value;
  const { limit, offset, previousTotal } = asked;
  // Calibre ranks every Book in one request; the page is cut here, and only its Books get snippets.
  const shown = books.slice(offset, offset + limit);
  // Before the snippets: Calibre holds the Library's lock while it builds them, also after a timeout.
  const records = await summariesOf(ports.server, search.libraryId, shown);
  const hits = await withSnippets(ports, search, shown);
  if (!hits.ok) return hits;
  const withinSelects = books.length === 0 ? await selectedByWithin(ports.server, search) : undefined;
  // The hints judge `within` by the Books it selects: any match means it selected some.
  const checked = await checkedWithin(ports.server, search, withinSelects ?? books.length);
  const total = books.length;
  const nextCursor = nextFullTextCursor({ ...search, total, offset }, hits.value.books.length, total);
  return ok({
    ...search,
    ...checked,
    ...(withinSelects !== undefined && { withinSelects }),
    total,
    // a count (limit 0) has no page, so no offset to show
    ...(offset > 0 && limit > 0 && { offset }),
    ...(previousTotal !== undefined && previousTotal !== total && { previousTotal }),
    books: records.ok ? withYears(hits.value.books, records.value) : hits.value.books,
    ...(!records.ok && { yearsFailure: records.error.code }),
    ...(nextCursor !== null && { nextCursor }),
    indexing,
    snippetsStoppedBy: hits.value.stop,
  });
}

/** The records of the page's Books, for their publication years; no request for an empty page. */
async function summariesOf(server: SearchFullTextServer, libraryId: string, books: readonly BookSummary[]) {
  if (books.length === 0) return ok([]);
  const ids = books.map((book) => book.id);
  return server.bookSummaries(libraryId, ids);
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
 * Each Book with its snippets, in order. After the first failure, or once the page has spent its
 * time budget (#447), the rest get none (null), except that full-text search turning off fails the
 * whole search: the matches would be stale.
 */
async function withSnippets(
  ports: SearchFullTextPorts,
  search: FtsQuery,
  books: BookSummary[],
): Promise<Result<{ books: FullTextHit[]; stop: SnippetsStop | null }, ContentServerError>> {
  const hits: FullTextHit[] = [];
  let stop: SnippetsStop | null = null;
  let startedAt: number | undefined;
  for (const book of books) {
    // the budget runs from the page's first snippet request, so a page of small Books never meets it
    if (stop === null && budgetSpent(startedAt, ports.clock.now())) stop = "time_budget";
    if (stop !== null) {
      hits.push({ ...book, snippets: null });
      continue;
    }
    startedAt ??= ports.clock.now();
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

/** Whether the snippets of a page, begun at `startedAt`, have used their time budget by `now`. */
const budgetSpent = (startedAt: number | undefined, now: number): boolean =>
  startedAt !== undefined && now - startedAt >= FULL_TEXT_SNIPPET_BUDGET_MS;

/** Repair Calibre's highlights, then show them as `>>match<<`. */
function displayedSnippets(query: string, snippets: string[], stemmer: Stemmer): string[] {
  const repaired = repairSnippets(query, snippets, { ...CALIBRE_HIGHLIGHT, stem: (w) => stemmer.stem(w) });
  return repaired.map((s) => s.replaceAll(CALIBRE_HIGHLIGHT.start, ">>").replaceAll(CALIBRE_HIGHLIGHT.end, "<<"));
}
