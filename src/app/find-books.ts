// Use-case: the Books a Calibre search expression matches in one Library, one page at a time,
// with the total. The expression goes to Calibre with its ISBNs in both forms (#237); `limit: 0`
// asks for the count alone.
// `sort: newest` lists the Books added last first (#179). A Cursor continues the search it came
// from, in its sort, and nothing else. Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { searchHint, type FoundBooks, type InvalidSearchCursor } from "../domain/book/found-books.js";
import { expandIsbns } from "../domain/book/isbn-search.js";
import { DEFAULT_BOOK_SORT, type BookSort } from "../domain/book/search.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { isInvalidCursor } from "../domain/kernel/cursor.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { decodeSearchCursor, encodeSearchCursor, type SearchPosition } from "../domain/book/search-cursor.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";

export interface FindBooksPorts {
  server: ContentServer;
  libraries: LibraryResolver;
}

export interface FindBooksRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  /** Calibre search expression; omitted = the cursor's, else every Book. */
  query?: string | undefined;
  /** Omitted = the cursor's sort, else Calibre's default order, by title. */
  sort?: BookSort | undefined;
  /** Books per page; 0 = only the total. */
  limit: number;
  cursor?: string | undefined;
}

/** A refused Cursor names no Library, even after the Library is resolved (#120). */
export type FindBooksError = ContentServerError | LibraryNotFound | InvalidSearchCursor | InLibrary<ContentServerError>;

/** The cursor's position, checked against the query and sort the call repeats; none without a cursor. */
function positionOf(request: FindBooksRequest): Result<SearchPosition | undefined, InvalidSearchCursor> {
  if (request.cursor === undefined) return ok(undefined);
  const position = decodeSearchCursor(request.cursor);
  if (isInvalidCursor(position)) return err(position);
  const otherQuery = request.query !== undefined && request.query !== position.query;
  // A page in another order would repeat or skip Books of the list the Cursor continues.
  const otherSort = request.sort !== undefined && request.sort !== position.sort;
  return otherQuery || otherSort ? err({ code: "invalid_cursor", reason: "other_search" }) : ok(position);
}

export async function findBooks(
  ports: FindBooksPorts,
  request: FindBooksRequest,
): Promise<Result<FoundBooks, FindBooksError>> {
  const position = positionOf(request);
  if (!position.ok) return position;
  const cursor = position.value;
  const library = await ports.libraries.resolve({
    requested: request.library,
    boundLibraryId: cursor?.libraryId,
    purpose: "read",
  });
  if (!library.ok) {
    return library.error.code === "bound_to_other_library"
      ? err({ code: "invalid_cursor", reason: "other_search" })
      : err(library.error);
  }
  const start = cursor ?? {
    libraryId: library.value,
    query: request.query ?? "",
    offset: 0,
    sort: request.sort ?? DEFAULT_BOOK_SORT,
  };
  return inLibrary(library.value, await pageAt(ports.server, start, request.limit));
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
 * any hint. Every page sends the query with its ISBNs expanded; the Cursor keeps the model's.
 */
async function pageAt(
  server: ContentServer,
  start: SearchPosition,
  limit: number,
): Promise<Result<FoundBooks, ContentServerError>> {
  const { libraryId, query, offset, sort } = start;
  const sent = expandIsbns(query);
  const page = await server.search(libraryId, sent.query, { offset, limit, sort });
  if (!page.ok) return page;
  const { total, bookIds } = page.value;
  const books = bookIds.length === 0 ? ok([]) : await server.bookSummaries(libraryId, bookIds);
  if (!books.ok) return books;
  const next = offset + bookIds.length;
  const nextCursor = bookIds.length > 0 && next < total ? encodeSearchCursor({ ...start, offset: next }) : null;
  return ok({
    libraryId,
    query,
    sort,
    total,
    offset,
    books: books.value,
    nextCursor,
    hint: searchHint(query, total),
    sentQuery: sent.expanded ? sent.query : null,
  });
}
