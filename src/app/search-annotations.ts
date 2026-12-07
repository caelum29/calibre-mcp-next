// Use-case: the human's Annotations in one Library (#180), a text search, one Book's full list, or
// both, one page at a time. Calibre gives every match at once, so the page is cut here and the
// Cursor carries the offset, bound to the query, Book, type and Library. Domain + ports only.
import { visibleAnnotations, type AnnotationType } from "../domain/annotations/annotation.js";
import {
  decodeAnnotationCursor,
  encodeAnnotationCursor,
  type AnnotationPosition,
} from "../domain/annotations/annotation-cursor.js";
import type { FoundAnnotations, NoAnnotationScope } from "../domain/annotations/found-annotations.js";
import { isInvalidCursor, type InvalidCursor } from "../domain/kernel/cursor.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";

/** The ports searchAnnotations runs over. */
export interface SearchAnnotationsPorts {
  server: ContentServer;
  libraries: LibraryResolver;
}

/** What one call asks for: a query, a Book or both, unless its cursor carries them. */
export interface SearchAnnotationsRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  /** Calibre full-text query over highlighted text, notes and bookmark titles; omitted = all in scope. */
  query?: string | undefined;
  /** One Book's Annotations only. */
  bookId?: number | undefined;
  /** One type only; omitted = both. */
  type?: AnnotationType | undefined;
  /** Annotations per page. */
  limit: number;
  cursor?: string | undefined;
}

/** A refused Cursor or a call without scope names no Library. */
export type SearchAnnotationsError =
  | ContentServerError
  | LibraryNotFound
  | InvalidCursor<"other_search">
  | NoAnnotationScope
  | InLibrary<ContentServerError>;

/** What one search asks for, before its Library is resolved. */
type Scope = Omit<AnnotationPosition, "libraryId">;

/** One page of the Annotations the request asks for. */
export async function searchAnnotations(
  ports: SearchAnnotationsPorts,
  request: SearchAnnotationsRequest,
): Promise<Result<FoundAnnotations, SearchAnnotationsError>> {
  const cursor = cursorOf(request);
  if (!cursor.ok) return cursor;
  const scope = cursor.value ?? scopeOf(request);
  // A Library's every Annotation is never listed unasked: a query or a Book narrows it.
  if (scope.query === null && scope.bookId === null) return err({ code: "invalid_input", reason: "no_scope" });
  const library = await ports.libraries.resolve({
    requested: request.library,
    boundLibraryId: cursor.value?.libraryId,
    purpose: "read",
  });
  if (!library.ok) {
    return library.error.code === "bound_to_other_library"
      ? err({ code: "invalid_cursor", reason: "other_search" })
      : err(library.error);
  }
  return inLibrary(library.value, await pageAt(ports.server, { ...scope, libraryId: library.value }, request.limit));
}

/** A query of blanks asks for nothing: it counts as none. */
const queryOf = (query: string | undefined): string | null =>
  query === undefined || query.trim() === "" ? null : query;

function scopeOf(request: SearchAnnotationsRequest): Scope {
  return { query: queryOf(request.query), bookId: request.bookId ?? null, type: request.type ?? null, offset: 0 };
}

/** The cursor's position, checked against what the call repeats; none without a cursor. */
function cursorOf(
  request: SearchAnnotationsRequest,
): Result<AnnotationPosition | undefined, InvalidCursor<"other_search">> {
  if (request.cursor === undefined) return ok(undefined);
  const position = decodeAnnotationCursor(request.cursor);
  if (isInvalidCursor(position)) return err(position);
  const query = queryOf(request.query);
  const differs =
    (query !== null && query !== position.query) ||
    (request.bookId !== undefined && request.bookId !== position.bookId) ||
    (request.type !== undefined && request.type !== position.type);
  return differs ? err({ code: "invalid_cursor", reason: "other_search" }) : ok(position);
}

/** The page of `limit` from the position on: Calibre gives every match, removed ones dropped here. */
async function pageAt(
  server: ContentServer,
  start: AnnotationPosition,
  limit: number,
): Promise<Result<FoundAnnotations, ContentServerError>> {
  const { libraryId, query, bookId, type, offset } = start;
  const stored = await server.annotations(libraryId, {
    query: query ?? undefined,
    bookId: bookId ?? undefined,
    type: type ?? undefined,
  });
  if (!stored.ok) return stored;
  const all = visibleAnnotations(stored.value);
  const annotations = all.slice(offset, offset + limit);
  const next = offset + annotations.length;
  const nextCursor =
    annotations.length > 0 && next < all.length ? encodeAnnotationCursor({ ...start, offset: next }) : null;
  return ok({ libraryId, query, bookId, type, total: all.length, offset, annotations, nextCursor });
}

/** searchAnnotations bound to its ports: what the tool injects (ADR-0021). */
export type SearchAnnotations = (
  request: SearchAnnotationsRequest,
) => Promise<Result<FoundAnnotations, SearchAnnotationsError>>;

/** Binds searchAnnotations to its ports; the Slice module calls it through provideOverPorts. */
export const createSearchAnnotations =
  (ports: SearchAnnotationsPorts): SearchAnnotations =>
  (request) =>
    searchAnnotations(ports, request);

/** DI token for {@link SearchAnnotations}. */
export const SEARCH_ANNOTATIONS = Symbol("SearchAnnotations");
