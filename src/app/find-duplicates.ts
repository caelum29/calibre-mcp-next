// Use-case: the Duplicate groups of a Library, or of the Books a query or book_ids select (Spec #483,
// #490, #492): reads every Book's summary of a Library of up to MAX_COMPARED_BOOKS, or searches a larger
// one per selected Book, groups with the one Duplicate rule and gives one page of the groups, with the
// Annotation counts of that page's Books. Read-only.
import type { BookSummaryRecord } from "../domain/book/book.js";
import { bookIdsOf, distinctBookIds, namesUuid, type NamedBookId } from "../domain/book/book-ref.js";
import { searchHintsOf } from "../domain/book/search-hints-of.js";
import { sentExpression } from "../domain/book/sent-expression.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { readAnnotationCounts } from "../domain/curation/book-facts.js";
import type { SelectionBoth } from "../domain/curation/check-run.js";
import { continueDuplicateCursor, duplicatePage, type DuplicatePosition } from "../domain/curation/duplicate-cursor.js";
import { duplicateComponents } from "../domain/curation/duplicate-component.js";
import { annotatedReports, duplicateReports } from "../domain/curation/duplicate-report.js";
import {
  MAX_COMPARED_BOOKS,
  type DuplicateGroupReport,
  type DuplicateRun,
  type InvalidDuplicateCursor,
} from "../domain/curation/duplicate-run.js";
import { givenText } from "../domain/kernel/cursor.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { missingFrom } from "../domain/write/report-lines.js";
import type { ContentServer } from "./ports/content-server.js";
import type { BookResolver } from "./ports/library-resolver.js";
import type { Settings } from "./ports/runtime.js";

type FindDuplicatesServer = Pick<ContentServer, "annotations" | "bookSummaries" | "search" | "searchTerms">;

/** What findDuplicates reads through: the Content Server, the Library choice and the Write gate. */
export interface FindDuplicatesPorts {
  server: FindDuplicatesServer;
  libraries: BookResolver;
  settings: Pick<Settings, "writeEnabled">;
}

/** One call of calibre_find_duplicates, in camelCase; a Cursor continues the run it came from. */
export interface FindDuplicatesRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  /** Calibre search expression naming whose Duplicates to find; omitted = the cursor's, else book_ids, else every Book. */
  query?: string | undefined;
  /** The Books whose Duplicates to find, by id or uuid; omitted = the cursor's, else the query, else every Book. */
  bookIds?: readonly (number | string)[] | undefined;
  /** Duplicate groups per page. */
  limit: number;
  cursor?: string | undefined;
}

/** A refused Cursor or selection names no Library (#120). */
export type FindDuplicatesError =
  | ContentServerError
  | LibraryNotFound
  | InvalidDuplicateCursor
  | SelectionBoth
  | InLibrary<ContentServerError>;

/** One page of the Duplicate groups of the Books the request selects, or why the call is refused. */
export async function findDuplicates(
  ports: FindDuplicatesPorts,
  request: FindDuplicatesRequest,
): Promise<Result<DuplicateRun, FindDuplicatesError>> {
  const query = givenText(request.query);
  const refs = request.bookIds ?? [];
  // Both named: neither is dropped in silence, as calibre_check_metadata does (#455).
  if (query !== undefined && refs.length > 0) return err({ code: "invalid_input", reason: "selection_both" });
  const continued = (bookIds: readonly NamedBookId[] | undefined) =>
    request.cursor === undefined ? ok(undefined) : continueDuplicateCursor(request.cursor, { query, bookIds });
  // A uuid is a book id only in the run's Library, so it is compared with the Cursor's once that is known.
  const position = continued(namesUuid(refs) ? undefined : refs);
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
  const named = await ports.libraries.bookIds(library.value, refs);
  if (!named.ok) return inLibrary(library.value, named);
  const same = continued(named.value);
  if (!same.ok) return same;
  const bookIds = distinctBookIds(named.value);
  const start = cursor ?? { libraryId: library.value, query: query ?? "", bookIds, after: 0 };
  const compared = await compare(ports.server, start);
  if (!compared.ok) return inLibrary(library.value, compared);
  const run = runPage(start, compared.value, { limit: request.limit, writesOff: !ports.settings.writeEnabled });
  return inLibrary(library.value, await withAnnotations(ports.server, run, compared.value.books));
}

/**
 * The page with its Books' Annotation counts; only they are read, never the Library's (#491). A login
 * Calibre gives no Annotations still gets the groups, and is told why the counts are missing.
 */
async function withAnnotations(
  server: FindDuplicatesServer,
  run: DuplicateRun,
  books: readonly BookSummaryRecord[],
): Promise<Result<DuplicateRun, ContentServerError>> {
  const ids = run.groups.flatMap((group) => group.books.map((book) => book.id));
  const read = await readAnnotationCounts(ids, (bookId) => server.annotations(run.libraryId, { bookId }));
  if (!read.ok) return read;
  if ("unavailable" in read.value) return ok({ ...run, annotationsUnavailable: read.value.unavailable });
  return ok({ ...run, groups: annotatedReports(run.groups, books, read.value.counts) });
}

/** What one call compared: the Library's size, its groups holding a selected Book, and the selection. */
interface Compared {
  libraryBooks: number;
  /** Books compared with: every Book of the Library, or 0 when capped. */
  compared: number;
  capped: boolean;
  groups: DuplicateGroupReport[];
  /** The summaries the groups came from: a page's Target Books are ranked from them again (#491). */
  books: readonly BookSummaryRecord[];
  selected: number;
  notFound: NamedBookId[];
  hints: string[];
}

/** The page of groups after the run's position, with what the run compared. */
function runPage(
  start: DuplicatePosition,
  { groups, books: _books, ...compared }: Compared,
  { limit, writesOff }: { limit: number; writesOff: boolean },
): DuplicateRun {
  const { page, nextCursor } = duplicatePage(start, groups, limit);
  const sent = sentExpression(start.query);
  return {
    libraryId: start.libraryId,
    // a run names Books one way (selection_both), so a query and book_ids never meet here
    query: start.query === "" ? null : start.query,
    sentQuery: sent.rewritten ? sent.query : null,
    bookIds: start.bookIds.length === 0 ? null : start.bookIds,
    ...compared,
    total: groups.length,
    groups: page,
    nextCursor,
    writesOff,
  };
}

/** Compares the run's selection with its Library: in memory, or by searches when the Library is over the cap. */
async function compare(
  server: FindDuplicatesServer,
  start: DuplicatePosition,
): Promise<Result<Compared, ContentServerError>> {
  const library = await libraryIds(server, start.libraryId);
  if (!library.ok) return library;
  const { total: libraryBooks, ids } = library.value;
  if (ids === undefined) return compareBySearch(server, start, libraryBooks);
  const books = await server.bookSummaries(start.libraryId, ids);
  if (!books.ok) return books;
  const chosen = await selection(server, start, books.value);
  if (!chosen.ok) return chosen;
  const { selected, notFound, hints } = chosen.value;
  const groups = duplicateReports(books.value, selected);
  const compared = books.value.length;
  return ok({
    libraryBooks,
    compared,
    capped: false,
    groups,
    books: books.value,
    selected: selected.size,
    notFound,
    hints,
  });
}

/** A run that compared nothing: `selected` is how many Books its selection holds, 0 for every Book. */
const capped = (libraryBooks: number, selected: number): Compared => ({
  libraryBooks,
  compared: 0,
  capped: true,
  groups: [],
  books: [],
  selected,
  notFound: [],
  hints: [],
});

/**
 * A Library over the cap: the Duplicates of a selection are searched for per Book, so the Library's size
 * does not matter; every Book, or a selection over the cap, is not compared (Spec #483 Q4c).
 */
async function compareBySearch(
  server: FindDuplicatesServer,
  start: DuplicatePosition,
  libraryBooks: number,
): Promise<Result<Compared, ContentServerError>> {
  const { libraryId, query, bookIds } = start;
  // The query is never sent here, so it has no total to hint by.
  if (query === "" && bookIds.length === 0) return ok(capped(libraryBooks, 0));
  const named =
    query === "" ? ok({ total: bookIds.length, bookIds: bookIdsOf(bookIds) }) : await searchSelection(server, start);
  if (!named.ok) return named;
  const { total } = named.value;
  if (total > MAX_COMPARED_BOOKS) return ok(capped(libraryBooks, total));
  const books = await server.bookSummaries(
    libraryId,
    named.value.bookIds.toSorted((a, b) => a - b),
  );
  if (!books.ok) return books;
  const linked = await duplicateComponents(books.value, {
    // Every hit: a cut-off list could drop the one copy.
    hitsOf: (expression) => server.search(libraryId, expression, { offset: 0, limit: libraryBooks }),
    summariesOf: (ids) => server.bookSummaries(libraryId, ids),
  });
  if (!linked.ok) return linked;
  const selected = new Set(books.value.map((book) => book.id));
  const notFound = missingFrom(bookIds, books.value);
  const hints = query === "" ? [] : await queryHints(server, start, total);
  const groups = duplicateReports(linked.value, selected);
  return ok({
    libraryBooks,
    compared: libraryBooks,
    capped: false,
    groups,
    books: linked.value,
    selected: selected.size,
    notFound,
    hints,
  });
}

/** A run's Library and Calibre query. */
type QueryRun = Pick<DuplicatePosition, "libraryId" | "query">;

/** The first MAX_COMPARED_BOOKS Books the run's query finds, and how many it finds. */
function searchSelection(server: FindDuplicatesServer, { libraryId, query }: QueryRun) {
  // The query goes to Calibre rewritten as calibre_find_books sends it (#237, #465, ADR-0042).
  return server.search(libraryId, sentExpression(query).query, { offset: 0, limit: MAX_COMPARED_BOOKS });
}

/** The Search hints of the run's query. A filler-word hint would send the model to a search of Book text. */
function queryHints(server: FindDuplicatesServer, { libraryId, query }: QueryRun, total: number) {
  return searchHintsOf(server, { libraryId, query, total }, { fillerWords: false });
}

/** The Books whose Duplicates the run finds: its book_ids, else what its query finds, else every Book. */
async function selection(
  server: FindDuplicatesServer,
  { libraryId, query, bookIds }: DuplicatePosition,
  books: readonly BookSummaryRecord[],
): Promise<Result<{ selected: Set<number>; notFound: NamedBookId[]; hints: string[] }, ContentServerError>> {
  const held = new Set(books.map((book) => book.id));
  if (bookIds.length > 0) {
    return ok({
      selected: new Set(bookIdsOf(bookIds).filter((id) => held.has(id))),
      notFound: missingFrom(bookIds, books),
      hints: [],
    });
  }
  if (query === "") return ok({ selected: held, notFound: [], hints: [] });
  const found = await searchSelection(server, { libraryId, query });
  if (!found.ok) return found;
  const hints = await queryHints(server, { libraryId, query }, found.value.total);
  return ok({ selected: new Set(found.value.bookIds), notFound: [], hints });
}

/** How many Books the Library holds and, up to MAX_COMPARED_BOOKS of them, their ids, ascending. */
async function libraryIds(
  server: FindDuplicatesServer,
  libraryId: string,
): Promise<Result<{ total: number; ids?: number[] }, ContentServerError>> {
  const found = await server.search(libraryId, "", { offset: 0, limit: MAX_COMPARED_BOOKS });
  if (!found.ok) return found;
  const { total, bookIds } = found.value;
  return ok(total > MAX_COMPARED_BOOKS ? { total } : { total, ids: bookIds.toSorted((a, b) => a - b) });
}

/** findDuplicates bound to its ports: what the tool injects (ADR-0021). */
export type FindDuplicates = (request: FindDuplicatesRequest) => Promise<Result<DuplicateRun, FindDuplicatesError>>;

/** Binds findDuplicates to its ports; the Curation module calls it through provideOverPorts. */
export const createFindDuplicates =
  (ports: FindDuplicatesPorts): FindDuplicates =>
  (request) =>
    findDuplicates(ports, request);

/** DI token for {@link FindDuplicates}. */
export const FIND_DUPLICATES = Symbol("FindDuplicates");
