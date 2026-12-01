// Use-case: the Book card of a Widget handle (ADR-0012): the details calibre_get_book gives of the one
// Book the handle names, a download link per Format (never carrying the login) and the cover thumbnail.
// A handle that names more than one Book is not a card's.
import { downloadLink, type BookDetails } from "../domain/book/book-details.js";
import type { BookCover } from "../domain/book/book.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { readWidgetHandle, type InvalidHandle } from "../domain/widget/widget-handle.js";
import { getBook, type GetBookError, type GetBookPorts } from "./get-book.js";
import type { Signer } from "./ports/runtime.js";

export interface BookCardPorts extends GetBookPorts {
  signer: Signer;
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

export type BookCardError = InvalidHandle | GetBookError;

export async function bookCard(
  ports: BookCardPorts,
  request: BookCardRequest,
): Promise<Result<BookCard, BookCardError>> {
  const handle = readWidgetHandle(ports.signer, request.handle);
  if (!handle.ok) return handle;
  const [id, ...more] = handle.value.bookIds;
  if (id === undefined || more.length > 0) return err({ code: "invalid_handle" });
  // Named by id, so a Library that is gone fails rather than falling back to the default one.
  const details = await getBook(ports, { id, library: handle.value.libraryId });
  if (!details.ok) return details;
  const { libraryId, book } = details.value;
  const cover = await ports.server.coverThumbnail(libraryId, id);
  return ok({
    details: details.value,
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
