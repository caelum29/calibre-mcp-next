// Use-case: the Cover board of a Widget handle (ADR-0012): the Books a search ranked, fetched by id
// in the order the model saw them, each with its cover thumbnail. Nothing is searched again, so any
// server process gives the same answer. A cover that cannot be fetched leaves its tile without one.
import { webUiLink } from "../domain/book/book-details.js";
import type { BookCover } from "../domain/book/book.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { readWidgetHandle, type InvalidHandle } from "../domain/widget/widget-handle.js";
import type { BoardBook, CoverBoardView } from "../domain/widget/widget-text.js";
import type { ContentServer, ContentServerSettings } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Signer } from "./ports/runtime.js";

type CoverBoardServer = Pick<ContentServer, "bookSummaries" | "coverThumbnail">;

export interface CoverBoardPorts {
  server: CoverBoardServer;
  libraries: LibraryResolver;
  signer: Signer;
  settings: Pick<ContentServerSettings, "serverUrl">;
}

export interface CoverBoardRequest {
  handle: string;
}

export type CoverBoardError = InvalidHandle | LibraryNotFound | ContentServerError | InLibrary<ContentServerError>;

export async function coverBoard(
  ports: CoverBoardPorts,
  request: CoverBoardRequest,
): Promise<Result<CoverBoardView, CoverBoardError>> {
  const handle = readWidgetHandle(ports.signer, request.handle);
  if (!handle.ok) return handle;
  const { libraryId, bookIds, label } = handle.value;
  // The Library must still exist: a Handle never falls back to the default Library.
  const library = await ports.libraries.resolve({ requested: libraryId, purpose: "read" });
  if (!library.ok) return library;
  const summaries = await ports.server.bookSummaries(library.value, bookIds);
  if (!summaries.ok) return inLibrary(library.value, summaries);
  const books: BoardBook[] = [];
  // A few covers at a time: a board of 50 Books must not open 50 requests to the Content Server at once.
  for (let at = 0; at < summaries.value.length; at += COVERS_AT_ONCE) {
    const batch = summaries.value.slice(at, at + COVERS_AT_ONCE);
    const covers = await Promise.all(batch.map(({ id }) => coverOf(ports.server, library.value, id)));
    batch.forEach(({ id, title, authors }, i) => {
      const link = webUiLink(ports.settings.serverUrl, library.value, id);
      books.push({ id, title, authors, link, cover: covers[i] ?? null });
    });
  }
  return ok({ libraryId: library.value, label, books });
}

const COVERS_AT_ONCE = 4;

/** A Book's cover thumbnail; null without one, or when it cannot be fetched: the tile shows a placeholder. */
async function coverOf(server: CoverBoardServer, libraryId: string, id: number): Promise<BookCover | null> {
  const cover = await server.coverThumbnail(libraryId, id);
  return (cover.ok && cover.value) || null;
}

/** coverBoard bound to its ports: what the tool injects (ADR-0021). */
export type CoverBoard = (request: CoverBoardRequest) => Promise<Result<CoverBoardView, CoverBoardError>>;

/** Binds coverBoard to its ports; the Slice module calls it through provideOverPorts. */
export const createCoverBoard =
  (ports: CoverBoardPorts): CoverBoard =>
  (request) =>
    coverBoard(ports, request);

/** DI token for {@link CoverBoard}. */
export const COVER_BOARD = Symbol("CoverBoard");
