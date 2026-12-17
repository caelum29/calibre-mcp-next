// Use-case: the Books a Calibre search expression matches in one Library, one page at a time,
// with the total. The expression goes to Calibre with its ISBNs in both forms (#237) and its regex
// parentheses escaped again (#465); `limit: 0` asks for the count alone.
// Its Sort names Calibre Fields as the query does (#392), `newest` the Books added last first (#179);
// a malformed one is refused before any request, as a malformed `include` is (#677); the custom columns
// an `include` names are checked against the Library's before the search (#679). A Cursor continues
// the search it came from, in its Sort and with its Fields, and nothing else. Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { FoundBooks, InvalidSearchCursor } from "../domain/book/found-books.js";
import { checkCommentsChars, type CommentsAsked, type InvalidCommentsChars } from "../domain/book/comments-chars.js";
import { DEFAULT_COMMENTS_CHARS } from "../domain/book/comments-excerpt.js";
import {
  includedColumns,
  parseInclude,
  refusedColumn,
  type BookInclude,
  type InvalidIncludedColumn,
  type MalformedInclude,
} from "../domain/book/include.js";
import { searchHintsOf } from "../domain/book/search-hints-of.js";
import { sentExpression } from "../domain/book/sent-expression.js";
import { DEFAULT_BOOK_SORT } from "../domain/book/search.js";
import { parseSort, type InvalidSort, type UnknownSortField } from "../domain/book/sort.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import {
  continueSearchCursor,
  nextSearchCursor,
  type SearchPosition,
  type SearchRepeated,
} from "../domain/book/search-cursor.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";

type FindBooksServer = Pick<ContentServer, "bookSummaries" | "customColumns" | "search" | "searchTerms">;

export interface FindBooksPorts {
  server: FindBooksServer;
  libraries: LibraryResolver;
}

export interface FindBooksRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  /** Calibre search expression; omitted = the cursor's, else every Book. */
  query?: string | undefined;
  /** The Sort as the call writes it (`-pubdate, title`); omitted = the cursor's, else Calibre's default order, by title. */
  sort?: string | undefined;
  /** The Fields each Book line shows, as the call writes them (`rating, tags`); omitted = the cursor's, else none. */
  include?: string | undefined;
  /** How many characters of each Book's Comments the page shows; omitted = the cursor's, else the default. */
  commentsChars?: number | undefined;
  /** Books per page; 0 = only the total. */
  limit: number;
  cursor?: string | undefined;
}

/** A refused Cursor names no Library, even after the Library is resolved (#120). */
export type FindBooksError =
  | ContentServerError
  | LibraryNotFound
  | InvalidSearchCursor
  | InvalidSort
  | MalformedInclude
  | InvalidCommentsChars
  | InLibrary<ContentServerError | UnknownSortField | InvalidIncludedColumn>;

export async function findBooks(
  ports: FindBooksPorts,
  request: FindBooksRequest,
): Promise<Result<FoundBooks, FindBooksError>> {
  const sort = request.sort === undefined ? ok(undefined) : parseSort(request.sort);
  if (!sort.ok) return sort;
  const include = includeOf(request);
  if (!include.ok) return include;
  const commentsChars = commentsCharsOf(request);
  const repeated = { query: request.query, sort: sort.value, include: include.value, commentsChars };
  const position = request.cursor === undefined ? ok(undefined) : continueSearchCursor(request.cursor, repeated);
  if (!position.ok) return position;
  const cursor = position.value;
  const comments = checkCommentsChars(commentsAsked(cursor ?? repeated, commentsChars, request.limit));
  if (!comments.ok) return comments;
  const library = await ports.libraries.resolve({
    requested: request.library,
    boundLibraryId: cursor?.libraryId,
    purpose: "read",
  });
  // The LibraryResolver answers in its own terms; a Cursor bound elsewhere is another search here.
  if (!library.ok) {
    return library.error.code === "bound_to_other_library"
      ? err({ code: "invalid_cursor", reason: "other_search" })
      : err(library.error);
  }
  if (cursor === undefined) {
    const checked = await checkColumns(ports.server, library.value, {
      written: request.include,
      include: include.value,
    });
    if (!checked.ok) return inLibrary(library.value, checked);
  }
  const start = cursor ?? firstPage(library.value, request.query, repeated);
  return inLibrary(library.value, await pageAt(ports.server, start, request.limit));
}

/** The call's `comments_chars`; a count shows no Comments, so it ignores one as it ignores `include`. */
function commentsCharsOf(request: FindBooksRequest): number | undefined {
  return request.limit === 0 ? undefined : request.commentsChars;
}

/** What the page asks of the Comments: its Fields are the Cursor's, else the call's, and so is its length unless the call gives one. */
function commentsAsked(
  search: SearchPosition | SearchRepeated,
  commentsChars: number | undefined,
  limit: number,
): CommentsAsked {
  return { include: search.include, commentsChars: commentsChars ?? search.commentsChars, limit };
}

/** Where a search without a Cursor starts. */
function firstPage(
  libraryId: string,
  query = "",
  { sort = DEFAULT_BOOK_SORT, include, commentsChars }: Omit<SearchRepeated, "query">,
): SearchPosition {
  return {
    libraryId,
    query,
    offset: 0,
    sort,
    ...(include && { include }),
    // the default is not stored, so a Cursor at the default reads as one from before #681
    ...(commentsChars !== undefined && commentsChars !== DEFAULT_COMMENTS_CHARS && { commentsChars }),
  };
}

/** The call's `include` in its parsed form; undefined when it gives none, or asks only for the count. */
function includeOf(request: FindBooksRequest): Result<BookInclude | undefined, MalformedInclude> {
  return request.include === undefined || request.limit === 0 ? ok(undefined) : parseInclude(request.include);
}

/**
 * Refuses an include that names a custom column the Library cannot show. The columns are read only for
 * a `#` name, so any other call costs what it did; a Cursor's include was checked when it was issued.
 */
async function checkColumns(
  server: FindBooksServer,
  libraryId: string,
  { written = "", include }: { written: string | undefined; include: BookInclude | undefined },
): Promise<Result<void, ContentServerError | InvalidIncludedColumn>> {
  const named = includedColumns(include);
  if (named.length === 0) return ok(undefined);
  const columns = await server.customColumns(libraryId);
  if (!columns.ok) return columns;
  const refused = refusedColumn(written, named, columns.value);
  return refused === null ? ok(undefined) : err(refused);
}

/** findBooks bound to its ports: what the tool injects (ADR-0021). */
export type FindBooks = (request: FindBooksRequest) => Promise<Result<FoundBooks, FindBooksError>>;

/** Binds findBooks to its ports; the Slice module calls it through provideOverPorts. */
export const createFindBooks =
  (ports: FindBooksPorts): FindBooks =>
  (request) =>
    findBooks(ports, request);

/** DI token for {@link FindBooks}. */
export const FIND_BOOKS = Symbol("FindBooks");

/**
 * One page of the search from `start`: the ids, then their titles and authors, the next cursor and
 * the Search hints. Every page sends the query rewritten (sentExpression); the Cursor keeps the model's.
 */
async function pageAt(
  server: FindBooksServer,
  start: SearchPosition,
  limit: number,
): Promise<Result<FoundBooks, ContentServerError | UnknownSortField>> {
  const { libraryId, query, offset, sort, include, commentsChars } = start;
  const sent = sentExpression(query);
  const page = await server.search(libraryId, sent.query, { offset, limit, sort });
  // Calibre refused the Sort, not the expression: the model fixes the sort.
  if (!page.ok && page.error.code === "invalid_query" && page.error.sort !== undefined) {
    return err({ code: "invalid_input", reason: "unknown_field", sort });
  }
  if (!page.ok) return page;
  const { total, bookIds } = page.value;
  const books = bookIds.length === 0 ? ok([]) : await server.bookSummaries(libraryId, bookIds);
  if (!books.ok) return books;
  const hints = await searchHintsOf(server, { libraryId, query, total });
  return ok({
    libraryId,
    query,
    sort,
    total,
    offset,
    books: books.value,
    // A count lists no Book, so it shows no Fields, even from a Cursor that carries some.
    ...(include !== undefined && limit > 0 && { include }),
    ...(commentsChars !== undefined && limit > 0 && { commentsChars }),
    nextCursor: nextSearchCursor(start, bookIds.length, total),
    hints,
    sentQuery: sent.rewritten ? sent.query : null,
  });
}
