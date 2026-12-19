// Use-case: open a Book's PDF in the Reader at a page (ADR-0051, #713). Loads the Book, checks it has a
// PDF, counts the PDF's pages from the page breaks of its Book text, checks the page, and issues the
// Reader's Handle for the file's current version. Without the Book text the page still opens, its page
// count unknown. Domain + ports only.
import type { BookNotFound } from "../domain/book/book-details.js";
import { pdfPageSpans, type PageSpan } from "../domain/book-text/page-offsets.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { issueReaderHandle } from "../domain/widget/reader-handle.js";
import type { NoPdf, PageOutOfRange, PdfPages, ShownBook } from "../domain/widget/reader-text.js";
import { signedOrUnavailable, type SignerUnavailable } from "../domain/widget/widget-handle.js";
import type { BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type { BookResolver } from "./ports/library-resolver.js";
import type { Signer } from "./ports/runtime.js";

type ShowBookServer = Pick<ContentServer, "book" | "formatRange">;

export interface ShowBookPorts {
  server: ShowBookServer;
  libraries: BookResolver;
  texts: BookTextSource;
  signer: Signer;
}

export interface ShowBookRequest {
  /** Numeric book id, or a uuid, bare or as `uuid:…`. */
  bookId: number | string;
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  /** The PDF page to open, from 1; omitted = 1. Not with `offset`. */
  page?: number | undefined;
  /** A character offset into the PDF's Book text: opens the page that holds it. */
  offset?: number | undefined;
  /** The Format `offset` came from; the Reader opens the PDF only. */
  format?: string | undefined;
  /** The tool call's signal, for the Book text's conversion. */
  signal?: AbortSignal | undefined;
}

/** The Book opened, and the Reader's Handle; a Signer that cannot sign costs the Reader, not the result. */
export interface ShowBookResult extends ShownBook {
  handle: Result<string, SignerUnavailable>;
}

export type ShowBookError =
  | ContentServerError
  | LibraryNotFound
  | InLibrary<ContentServerError | BookNotFound | NoPdf | PageOutOfRange>;

export async function showBook(
  ports: ShowBookPorts,
  request: ShowBookRequest,
): Promise<Result<ShowBookResult, ShowBookError>> {
  const library = await ports.libraries.resolve({ requested: request.library, purpose: "read" });
  if (!library.ok) return library;
  return inLibrary(library.value, await showIn(ports, library.value, request));
}

/** Reader v1 draws PDF only (ADR-0051). */
const FORMAT = "PDF";

async function showIn(
  ports: ShowBookPorts,
  libraryId: string,
  request: ShowBookRequest,
): Promise<Result<ShowBookResult, ContentServerError | BookNotFound | NoPdf | PageOutOfRange>> {
  const found = await ports.libraries.bookId(libraryId, request.bookId);
  if (!found.ok) return found;
  const bookId = found.value;
  const book = await ports.server.book(libraryId, bookId);
  if (!book.ok) return book;
  if (!book.value) return err({ code: "book_not_found", id: String(bookId), libraryId });
  const { title, authors, formats } = book.value;
  if (!formats.includes(FORMAT)) return err({ code: "format_not_found", bookId, formats });
  const spans = await pdfPageSpansOf(ports.texts, { libraryId, bookId, signal: request.signal });
  const page = request.page ?? 1;
  const pages = pagesAt(spans, page);
  if (!pages.ok) return pages;
  // the version the Handle names is the one the bytes tool checks every chunk against (#712)
  const served = await ports.server.formatRange({ libraryId, bookId, format: FORMAT }, { start: 0, length: 1 });
  // a file of no bytes has no page 1 either
  if (!served.ok) {
    const { error } = served;
    return error.code === "invalid_position" ? err({ code: "invalid_position", page, pageCount: 0 }) : err(error);
  }
  const what = { libraryId, bookId, format: FORMAT, version: served.value.version };
  return ok({
    libraryId,
    book: { id: bookId, title, authors },
    format: FORMAT,
    page,
    pages: pages.value,
    handle: signedOrUnavailable(() => issueReaderHandle(ports.signer, what)),
  });
}

/** The spans of the PDF's pages in its Book text; null when that text cannot be had, which costs only the count. */
async function pdfPageSpansOf(
  texts: BookTextSource,
  request: { libraryId: string; bookId: number; signal: AbortSignal | undefined },
): Promise<PageSpan[] | null> {
  const text = await texts.bookText({ ...request, format: FORMAT });
  return text.ok ? pdfPageSpans(text.value.text) : null;
}

/** The page count and `page`'s span; null with the spans unknown; invalid_position for a page the PDF lacks. */
function pagesAt(spans: PageSpan[] | null, page: number): Result<PdfPages | null, PageOutOfRange> {
  const outside = err<PageOutOfRange>({ code: "invalid_position", page, pageCount: spans?.length ?? null });
  if (page < 1) return outside;
  if (spans === null) return ok(null);
  const span = spans[page - 1];
  return span === undefined ? outside : ok({ count: spans.length, span });
}

/** showBook bound to its ports: what the tool injects (ADR-0021). */
export type ShowBook = (request: ShowBookRequest) => Promise<Result<ShowBookResult, ShowBookError>>;

/** Binds showBook to its ports; the Slice module calls it through provideOverPorts. */
export const createShowBook =
  (ports: ShowBookPorts): ShowBook =>
  (request) =>
    showBook(ports, request);

/** DI token for {@link ShowBook}. */
export const SHOW_BOOK = Symbol("ShowBook");
