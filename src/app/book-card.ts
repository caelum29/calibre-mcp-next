// Use-case: the Book card of a Widget handle (ADR-0012): the details calibre_get_book gives of the one
// Book the handle names, a download link per Format (never carrying the login) and the cover thumbnail.
// A handle that names more than one Book is not a card's.
import { bookFields, downloadLink, webUiLink, type BookDetails } from "../domain/book/book-details.js";
import type { BookCover } from "../domain/book/book.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { readWidgetHandle, type InvalidHandle } from "../domain/widget/widget-handle.js";
import { inLibrary } from "../domain/library/in-library.js";
import type { BookNotFound } from "../domain/book/book-details.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer, ContentServerSettings } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Signer } from "./ports/runtime.js";

export interface BookCardPorts {
  server: ContentServer;
  libraries: LibraryResolver;
  signer: Signer;
  settings: Pick<ContentServerSettings, "serverUrl">;
}

export interface BookCardRequest {
  handle: string;
}

/** A link that downloads one Format from the Content Server. */
export interface FormatDownload {
  format: string;
  url: string;
}

/** What the Book card shows. */
export interface BookCard {
  details: BookDetails;
  downloads: FormatDownload[];
  /** The cover thumbnail; null without one, or when it cannot be fetched. */
  cover: BookCover | null;
}

export type BookCardError =
  | InvalidHandle
  | ContentServerError
  | LibraryNotFound
  | InLibrary<ContentServerError | BookNotFound>;

export async function bookCard(
  ports: BookCardPorts,
  request: BookCardRequest,
): Promise<Result<BookCard, BookCardError>> {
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
    downloads: book.formats.map((format) => ({
      format,
      url: downloadLink(ports.settings.serverUrl, { libraryId, bookId: id, format }),
    })),
    cover: (cover.ok && cover.value) || null,
  });
}

/** bookCard bound to its ports: what the tool injects (ADR-0021). */
export type BookCardOf = (request: BookCardRequest) => Promise<Result<BookCard, BookCardError>>;

/** Binds bookCard to its ports; the Slice module calls it through provideOverPorts. */
export const createBookCard =
  (ports: BookCardPorts): BookCardOf =>
  (request) =>
    bookCard(ports, request);

/** DI token for {@link BookCardOf}. */
export const BOOK_CARD = Symbol("BookCard");
