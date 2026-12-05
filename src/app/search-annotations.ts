// Use-case: the human's Annotations in one Library (#180), a text search, one Book's full list, or
// both, one page at a time. Calibre gives every match at once, so the page is cut here and the
// Cursor carries the offset, bound to the query, Book, type and Library. Domain + ports only.
import type { AnnotationType } from "../domain/annotations/annotation.js";
import type { FoundAnnotations, NoAnnotationScope } from "../domain/annotations/found-annotations.js";
import type { InvalidCursor } from "../domain/book/found-books.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { Result } from "../domain/kernel/result.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";

export interface SearchAnnotationsPorts {
  server: ContentServer;
  libraries: LibraryResolver;
}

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
  | InvalidCursor
  | NoAnnotationScope
  | InLibrary<ContentServerError>;

/** One page of the Annotations the request asks for. */
export function searchAnnotations(
  ports: SearchAnnotationsPorts,
  request: SearchAnnotationsRequest,
): Promise<Result<FoundAnnotations, SearchAnnotationsError>> {
  throw new Error(`not implemented: searchAnnotations over ${typeof ports.server} for ${request.limit}`);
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
