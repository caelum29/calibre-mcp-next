// The LibraryResolver port: a port over the Content Server, implemented in app/library-resolver.ts and
// bound in CalibreCoreModule (ADR-0019), so every Slice decides which Library a call means the same
// way (ADR-0026). The same object resolves the Book a call names ({@link BookResolver}, #473). Its file takes the port's name rather than an adapter group's, like book-text.ts.
import type { BookNotFound } from "../../domain/book/book-details.js";
import type { NamedBookId } from "../../domain/book/book-ref.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { Result } from "../../domain/kernel/result.js";
import type { InLibrary } from "../../domain/library/in-library.js";
import type { BoundToOtherLibrary, LibraryNotFound, LibraryRequest } from "../../domain/library/library-choice.js";

/**
 * Every way resolving a Library can fail. A library info failure names the bound Library when the
 * call has one; a bound Library other than the named one is for the use-case to refuse in its own terms.
 */
export type LibraryResolutionError =
  | ContentServerError
  | InLibrary<ContentServerError>
  | LibraryNotFound
  | BoundToOtherLibrary;

/** A call bound to no Library: nothing it carries can be bound to another Library. */
export type UnboundLibraryRequest = Omit<LibraryRequest, "boundLibraryId"> & { boundLibraryId?: undefined };

/** How a call bound to no Library can fail: library info, or no Library to choose. */
export type UnboundResolutionError = ContentServerError | LibraryNotFound;

/** Which Library ID a call means, for Read and Write use-cases alike (ADR-0026). */
export interface LibraryResolver {
  resolve(request: UnboundLibraryRequest): Promise<Result<string, UnboundResolutionError>>;
  resolve(request: LibraryRequest): Promise<Result<string, LibraryResolutionError>>;
}

/**
 * What a call names: its Library, and a Book in it by number or uuid (#473). One object answers both,
 * so every use-case that takes a Book by uuid already holds the port.
 */
export interface BookResolver extends LibraryResolver {
  /**
   * The numeric book id `ref` names in the Library: a number or numeric string as it is, with no
   * request; a uuid, bare or as `uuid:…`, by one search. `book_not_found` for a uuid with no Book and
   * for any other string.
   */
  bookId(libraryId: string, ref: number | string): Promise<Result<number, ContentServerError | BookNotFound>>;
  /**
   * The numeric book id of each of `refs`, position by position, so a Book named by id and by uuid is there
   * twice; one that names no Book stays as given. Numbers cost no request, and all the uuids one search
   * per 100: more do not fit Calibre's 8 KB limit on a request line.
   */
  bookIds(libraryId: string, refs: readonly (number | string)[]): Promise<Result<NamedBookId[], ContentServerError>>;
}

/** DI token for {@link LibraryResolver}; what is bound to it is a {@link BookResolver}. */
export const LIBRARY_RESOLVER = Symbol("LibraryResolver");
