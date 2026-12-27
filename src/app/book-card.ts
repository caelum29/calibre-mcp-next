// Use-case: the Book card of a Widget handle (ADR-0012): the details calibre_get_book gives of the one
// Book the handle names, a download link per Format (never carrying the login), its Comments as plain
// text and the cover thumbnail. A handle that names more than one Book is not a card's.
import { bookFields, webUiLink } from "../domain/book/book-details.js";
import { cardComments } from "../domain/book/long-text.js";
import { formatDownloads } from "../domain/book/book-files.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { readWidgetHandle, type InvalidHandle } from "../domain/widget/widget-handle.js";
import type { BookCardView } from "../domain/widget/widget-text.js";
import { inLibrary } from "../domain/library/in-library.js";
import type { BookNotFound } from "../domain/book/book-details.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer, ContentServerSettings } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Signer } from "./ports/runtime.js";

type BookCardServer = Pick<ContentServer, "book" | "coverThumbnail">;

export interface BookCardPorts {
  server: BookCardServer;
  libraries: LibraryResolver;
  signer: Signer;
  settings: Pick<ContentServerSettings, "serverUrl">;
}

export interface BookCardRequest {
  handle: string;
}

export type BookCardError =
  | InvalidHandle
  | ContentServerError
  | LibraryNotFound
  | InLibrary<ContentServerError | BookNotFound>;

export async function bookCard(
  ports: BookCardPorts,
  request: BookCardRequest,
): Promise<Result<BookCardView, BookCardError>> {
  const handle = readWidgetHandle(ports.signer, request.handle);
  if (!handle.ok) return handle;
  const [id, ...more] = handle.value.bookIds;
  if (id === undefined || more.length > 0) return err({ code: "invalid_handle" });
  // Named by id, so a Library that is gone fails rather than falling back to the default one.
  const library = await ports.libraries.resolve({ requested: handle.value.libraryId, purpose: "read" });
  if (!library.ok) return library;
  const libraryId = library.value;
  const found = await ports.server.book(libraryId, id);
  if (!found.ok) return inLibrary(libraryId, found);
  if (!found.value) return err({ code: "book_not_found", id: String(id), libraryId });
  const book = bookFields(found.value);
  const link = webUiLink(ports.settings.serverUrl, libraryId, id);
  const cover = await ports.server.coverThumbnail(libraryId, id);
  return ok({
    details: { libraryId, link, book },
    downloads: formatDownloads(ports.settings.serverUrl, { libraryId, bookId: id, formats: book.formats }),
    comments: cardComments(found.value.comments ?? ""),
    cover: (cover.ok && cover.value) || null,
  });
}

/** bookCard bound to its ports: what the tool injects (ADR-0021). */
export type BookCard = (request: BookCardRequest) => Promise<Result<BookCardView, BookCardError>>;

/** Binds bookCard to its ports; the Slice module calls it through provideOverPorts. */
export const createBookCard =
  (ports: BookCardPorts): BookCard =>
  (request) =>
    bookCard(ports, request);

/** DI token for {@link BookCard}. */
export const BOOK_CARD = Symbol("BookCard");
