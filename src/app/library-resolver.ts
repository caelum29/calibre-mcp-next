// The LibraryResolver port over the Content Server (ADR-0026): one library info request per call,
// no cache, then the domain's choice. It also resolves the Book a call names by number or uuid (#473).
// Read and Write use-cases depend on the port, never on each other (ADR-0019). Domain + ports only.
import type { BookNotFound } from "../domain/book/book-details.js";
import { parseBookRef, uuidQuery } from "../domain/book/book-ref.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { inLibrary } from "../domain/library/in-library.js";
import { resolveLibrary, type LibraryRequest } from "../domain/library/library-choice.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import type { ContentServer } from "./ports/content-server.js";
import type {
  BookResolver,
  LibraryResolutionError,
  UnboundLibraryRequest,
  UnboundResolutionError,
} from "./ports/library-resolver.js";

type LibraryResolverServer = Pick<ContentServer, "bookSummaries" | "libraryInfo" | "search">;

/** The ports the resolver composes. */
export interface LibraryResolverPorts {
  server: LibraryResolverServer;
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
  return {
    resolve,
    bookId: (libraryId, ref) => bookIdIn(ports.server, libraryId, ref),
    bookIds: () => Promise.reject(new Error(`not implemented over ${typeof ports.server}`)),
  };
}

/** The numeric book id `ref` names in the Library, searching only for a uuid. */
async function bookIdIn(
  server: LibraryResolverServer,
  libraryId: string,
  ref: number | string,
): Promise<Result<number, ContentServerError | BookNotFound>> {
  const parsed = parseBookRef(ref);
  if (parsed?.kind === "id") return ok(parsed.id);
  const notFound = err<BookNotFound>({ code: "book_not_found", id: String(ref), libraryId });
  if (!parsed) return notFound;
  const page = await server.search(libraryId, uuidQuery(parsed.uuid), { offset: 0, limit: 1 });
  if (!page.ok) return page;
  const [id] = page.value.bookIds;
  return id === undefined ? notFound : ok(id);
}
