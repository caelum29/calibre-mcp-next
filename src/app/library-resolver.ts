// The LibraryResolver port over the Content Server (ADR-0026): one library info request per call,
// no cache, then the domain's choice. It also resolves the Books a call names by number or uuid (#473, #476).
// Read and Write use-cases depend on the port, never on each other (ADR-0019). Domain + ports only.
import type { BookNotFound } from "../domain/book/book-details.js";
import { parseBookRef, uuidQuery, type ResolvedBookRef } from "../domain/book/book-ref.js";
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
import type { Settings } from "./ports/runtime.js";

type LibraryResolverServer = Pick<ContentServer, "bookSummaries" | "libraryInfo" | "search">;

/** The ports the resolver composes. */
export interface LibraryResolverPorts {
  server: LibraryResolverServer;
  /** Read for the Default Library a user set; without it the Content Server's own is the default. */
  settings?: Pick<Settings, "library">;
}

/** A {@link BookResolver}, which is the LibraryResolver too, over the given ports. */
export function createLibraryResolver(ports: LibraryResolverPorts): BookResolver {
  function resolve(request: UnboundLibraryRequest): Promise<Result<string, UnboundResolutionError>>;
  function resolve(request: LibraryRequest): Promise<Result<string, LibraryResolutionError>>;
  async function resolve(request: LibraryRequest): Promise<Result<string, LibraryResolutionError>> {
    // No cache: a Library added or removed in Calibre counts from the next call on.
    const info = await ports.server.libraryInfo();
    if (info.ok) return resolveLibrary(info.value, request, ports.settings?.library);
    // A call bound to a Library names it even when library info failed, so the `tool call` line can (#120).
    return request.boundLibraryId === undefined ? info : inLibrary(request.boundLibraryId, info);
  }
  return {
    resolve,
    bookId: (libraryId, ref) => bookIdIn(ports.server, libraryId, ref),
    bookIds: (libraryId, refs) => bookIdsIn(ports.server, libraryId, refs),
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

/**
 * The most uuids one search asks for: Calibre answers 400 to a request line over 8 KB (checked on 9.21),
 * which about 135 of them fill.
 */
const UUIDS_PER_SEARCH = 100;

/** Each of `refs` as the numeric book id it names in the Library, or as given when it names no Book. */
async function bookIdsIn(
  server: LibraryResolverServer,
  libraryId: string,
  refs: readonly (number | string)[],
): Promise<Result<ResolvedBookRef[], ContentServerError>> {
  const parsed = refs.map((ref) => ({ ref, named: parseBookRef(ref) }));
  const uuids = [...new Set(parsed.flatMap(({ named }) => (named?.kind === "uuid" ? [named.uuid] : [])))];
  const idOf = new Map<string, number>();
  for (let at = 0; at < uuids.length; at += UUIDS_PER_SEARCH) {
    // Sequential on purpose: one request at a time on the Content Server.
    const found = await idsByUuid(server, libraryId, uuids.slice(at, at + UUIDS_PER_SEARCH));
    if (!found.ok) return found;
    for (const [uuid, id] of found.value) idOf.set(uuid, id);
  }
  return ok(
    parsed.map(({ ref, named }) => (named?.kind === "id" ? named.id : ((named && idOf.get(named.uuid)) ?? ref))),
  );
}

/** The Books that have one of `uuids`, found with one search, as uuid and book id. */
async function idsByUuid(
  server: LibraryResolverServer,
  libraryId: string,
  uuids: readonly string[],
): Promise<Result<[string, number][], ContentServerError>> {
  const page = await server.search(libraryId, uuids.map(uuidQuery).join(" or "), { offset: 0, limit: uuids.length });
  if (!page.ok) return page;
  // A search answers with book ids only, so the summaries say which Book has which uuid.
  const books = await server.bookSummaries(libraryId, page.value.bookIds);
  return books.ok ? ok(books.value.flatMap(({ id, uuid }) => (uuid ? [[uuid.toLowerCase(), id]] : []))) : books;
}
