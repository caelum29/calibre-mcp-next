// Use-case: the Metadata checks of a Library or part of it (ADR-0041, #456): selects the Books (the
// whole Library, a Calibre query or book_ids, up to MAX_CHECKED_BOOKS), reads their summaries in
// batches, runs the checks and gives one page of the Metadata issues with the counts over the whole
// run. A Cursor continues the run it came from, and nothing else. Read-only. Domain + ports only.
import type { BookSummaryRecord } from "../domain/book/book.js";
import { searchHintsOf } from "../domain/book/search-hints-of.js";
import { sentExpression } from "../domain/book/sent-expression.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import {
  continueCheckCursor,
  distinctIds,
  nextCheckCursor,
  type CheckPosition,
} from "../domain/curation/check-cursor.js";
import {
  MAX_CHECKED_BOOKS,
  type InvalidCheckCursor,
  type MetadataCheckRun,
  type SelectionBoth,
} from "../domain/curation/check-run.js";
import { checksOf, runMetadataChecks, type MetadataCheck } from "../domain/curation/metadata-check.js";
import { givenText } from "../domain/kernel/cursor.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Settings } from "./ports/runtime.js";

type CheckMetadataServer = Pick<ContentServer, "bookSummaries" | "search" | "searchTerms">;

/** What checkMetadata reads through: the Content Server, the Library choice and the Write gate. */
export interface CheckMetadataPorts {
  server: CheckMetadataServer;
  libraries: LibraryResolver;
  settings: Pick<Settings, "writeEnabled">;
}

/** One call of calibre_check_metadata, in camelCase; a Cursor continues the run it came from. */
export interface CheckMetadataRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  /** Calibre search expression; omitted = the cursor's, else book_ids, else every Book. */
  query?: string | undefined;
  /** The Books to check by id; omitted = the cursor's, else the query, else every Book. */
  bookIds?: readonly number[] | undefined;
  /** The checks to run; omitted = the cursor's, else every check. */
  checks?: readonly MetadataCheck[] | undefined;
  /** Issue lines per page. */
  limit: number;
  cursor?: string | undefined;
}

/** A refused Cursor or selection names no Library (#120). */
export type CheckMetadataError =
  | ContentServerError
  | LibraryNotFound
  | InvalidCheckCursor
  | SelectionBoth
  | InLibrary<ContentServerError>;

/** One page of a check run over the Books the request selects, or why the call is refused. */
export async function checkMetadata(
  ports: CheckMetadataPorts,
  request: CheckMetadataRequest,
): Promise<Result<MetadataCheckRun, CheckMetadataError>> {
  const query = givenText(request.query);
  const bookIds = request.bookIds ?? [];
  // Both named: neither is dropped in silence, as calibre_update_books does (old #214).
  if (query !== undefined && bookIds.length > 0) return err({ code: "invalid_input", reason: "selection_both" });
  const repeated = { query, bookIds, checks: request.checks };
  const position = request.cursor === undefined ? ok(undefined) : continueCheckCursor(request.cursor, repeated);
  if (!position.ok) return position;
  const cursor = position.value;
  const library = await ports.libraries.resolve({
    requested: request.library,
    boundLibraryId: cursor?.libraryId,
    purpose: "read",
  });
  // The LibraryResolver answers in its own terms; a Cursor bound elsewhere is another run here.
  if (!library.ok) {
    return library.error.code === "bound_to_other_library"
      ? err({ code: "invalid_cursor", reason: "other_run" })
      : err(library.error);
  }
  const start = cursor ?? {
    libraryId: library.value,
    query: query ?? "",
    bookIds: distinctIds(bookIds),
    checks: checksOf(request.checks),
    offset: 0,
  };
  const selected = await selectBooks(ports.server, start);
  if (!selected.ok) return inLibrary(library.value, selected);
  // A filler-word hint would send the model to a search of Book text, which checks nothing.
  const search = { libraryId: start.libraryId, query: start.query, total: selected.value.matched };
  const hints = await searchHintsOf(ports.server, search, { fillerWords: false });
  const page = { limit: request.limit, writesOff: !ports.settings.writeEnabled, hints };
  return ok(runPage(start, selected.value, page));
}

/** The Books a run checks, read, with how many its selection names. */
interface SelectedBooks {
  books: BookSummaryRecord[];
  matched: number;
  notFound: number[];
}

/** Runs the checks over the Books read: the counts over all of them and the page from the run's offset. */
function runPage(
  start: CheckPosition,
  { books, matched, notFound }: SelectedBooks,
  { limit, writesOff, hints }: { limit: number; writesOff: boolean; hints: string[] },
): MetadataCheckRun {
  const narrowed = start.query !== "" || start.bookIds.length > 0;
  const issues = runMetadataChecks(books, { checks: start.checks, narrowed });
  const page = issues.slice(start.offset, start.offset + limit);
  const sent = sentExpression(start.query);
  return {
    libraryId: start.libraryId,
    // a run names Books one way (selection_both), so a query and book_ids never meet here
    query: start.query === "" ? null : start.query,
    sentQuery: sent.rewritten ? sent.query : null,
    hints,
    bookIds: start.bookIds.length === 0 ? null : start.bookIds,
    checks: start.checks,
    matched,
    booksRead: books.length,
    capped: matched > MAX_CHECKED_BOOKS,
    notFound,
    counts: start.checks.map((check) => ({ check, count: issues.filter((issue) => issue.check === check).length })),
    total: issues.length,
    offset: start.offset,
    issues: page,
    nextCursor: nextCheckCursor(start, page.length, issues.length),
    writesOff,
  };
}

/** The Books a run names, up to MAX_CHECKED_BOOKS of them: its book_ids, else what its query finds. */
async function selectBooks(
  server: CheckMetadataServer,
  { libraryId, query, bookIds }: CheckPosition,
): Promise<Result<SelectedBooks, ContentServerError>> {
  if (bookIds.length > 0) {
    const asked = bookIds.slice(0, MAX_CHECKED_BOOKS);
    const read = await summariesOf(server, libraryId, asked);
    if (!read.ok) return read;
    const found = new Set(read.value.map((book) => book.id));
    const notFound = asked.filter((id) => !found.has(id));
    return ok({ books: read.value, matched: bookIds.length, notFound });
  }
  const matched = await searchUpToCap(server, libraryId, query);
  if (!matched.ok) return matched;
  const read = await summariesOf(
    server,
    libraryId,
    matched.value.ids.toSorted((a, b) => a - b),
  );
  return read.ok ? ok({ books: read.value, matched: matched.value.total, notFound: [] }) : read;
}

/** The first search page: it gives the total, so the rest comes in one more request. */
const FIRST_SEARCH_PAGE = 100;

/** Ids per Book summaries read: keeps each request's URL short. */
const SUMMARY_BATCH = 100;

/** The ids a query finds, up to MAX_CHECKED_BOOKS, and how many it finds in all. */
async function searchUpToCap(
  server: CheckMetadataServer,
  libraryId: string,
  query: string,
): Promise<Result<{ total: number; ids: number[] }, ContentServerError>> {
  // The query goes to Calibre rewritten as calibre_find_books sends it (#237, #465, ADR-0042).
  const sent = sentExpression(query).query;
  const first = await server.search(libraryId, sent, { offset: 0, limit: FIRST_SEARCH_PAGE });
  if (!first.ok) return first;
  const { total } = first.value;
  const ids = [...first.value.bookIds];
  const wanted = Math.min(total, MAX_CHECKED_BOOKS);
  // One more page for the rest: Calibre answers a page of up to the cap in one request.
  if (ids.length < wanted) {
    const rest = await server.search(libraryId, sent, { offset: ids.length, limit: wanted - ids.length });
    if (!rest.ok) return rest;
    ids.push(...rest.value.bookIds);
  }
  return ok({ total, ids });
}

/** The Books of `ids` that exist, read in batches, in the order given. */
async function summariesOf(
  server: CheckMetadataServer,
  libraryId: string,
  ids: readonly number[],
): Promise<Result<BookSummaryRecord[], ContentServerError>> {
  const books: BookSummaryRecord[] = [];
  for (let at = 0; at < ids.length; at += SUMMARY_BATCH) {
    // Sequential on purpose: one request at a time on the Content Server.
    const batch = await server.bookSummaries(libraryId, ids.slice(at, at + SUMMARY_BATCH));
    if (!batch.ok) return batch;
    books.push(...batch.value);
  }
  return ok(books);
}

/** checkMetadata bound to its ports: what the tool injects (ADR-0021). */
export type CheckMetadata = (request: CheckMetadataRequest) => Promise<Result<MetadataCheckRun, CheckMetadataError>>;

/** Binds checkMetadata to its ports; the Curation module calls it through provideOverPorts. */
export const createCheckMetadata =
  (ports: CheckMetadataPorts): CheckMetadata =>
  (request) =>
    checkMetadata(ports, request);

/** DI token for {@link CheckMetadata}. */
export const CHECK_METADATA = Symbol("CheckMetadata");
