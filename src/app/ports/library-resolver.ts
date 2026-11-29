// The LibraryResolver port: a port over the Content Server, implemented in app/library-resolver.ts and
// bound in CalibreCoreModule (ADR-0019), so every Slice decides which Library a call means the same
// way (ADR-0026). Its file takes the port's name rather than an adapter group's, like book-text.ts.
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

/** DI token for {@link LibraryResolver}. */
export const LIBRARY_RESOLVER = Symbol("LibraryResolver");
