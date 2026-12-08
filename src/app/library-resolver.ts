// The LibraryResolver port over the Content Server (ADR-0026): one library info request per call,
// no cache, then the domain's choice. Read and Write use-cases depend on the port, never on each
// other (ADR-0019). Domain + ports only.
import type { BookNotFound } from "../domain/book/book-details.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { inLibrary } from "../domain/library/in-library.js";
import { resolveLibrary, type LibraryRequest } from "../domain/library/library-choice.js";
import type { Result } from "../domain/kernel/result.js";
import type { ContentServer } from "./ports/content-server.js";
import type {
  BookResolver,
  LibraryResolutionError,
  UnboundLibraryRequest,
  UnboundResolutionError,
} from "./ports/library-resolver.js";

/** The ports the resolver composes. */
export interface LibraryResolverPorts {
  server: ContentServer;
}

/** A {@link BookResolver}, which is the LibraryResolver too, over the given ports. */
export function createLibraryResolver(ports: LibraryResolverPorts): BookResolver {
  function resolve(request: UnboundLibraryRequest): Promise<Result<string, UnboundResolutionError>>;
  function resolve(request: LibraryRequest): Promise<Result<string, LibraryResolutionError>>;
  async function resolve(request: LibraryRequest): Promise<Result<string, LibraryResolutionError>> {
    // No cache: a Library added or removed in Calibre counts from the next call on.
    const info = await ports.server.libraryInfo();
    if (info.ok) return resolveLibrary(info.value, request);
    // A call bound to a Library names it even when library info failed, so the `tool call` line can (#120).
    return request.boundLibraryId === undefined ? info : inLibrary(request.boundLibraryId, info);
  }
  function bookId(libraryId: string, ref: number | string): Promise<Result<number, ContentServerError | BookNotFound>> {
    throw new Error(`not implemented: ${String(Object.keys(ports))} ${libraryId} ${ref}`);
  }
  return { resolve, bookId };
}
