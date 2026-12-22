// Use-case: open a Book's PDF in the Reader at a page or a character offset (ADR-0051, #713, #715).
// Loads the Book, checks it has a PDF, finds the place from the page breaks of its Book text, names the
// Outline section there, and issues the Reader's Handle for the file's current version. Without the
// Book text a page still opens, its page count unknown; an offset does not. Domain + ports only.
import { chooseExtractFormat } from "../domain/book-text/extract-format.js";
import { pdfPageAt, pdfPageSpans, type PageSpan } from "../domain/book-text/page-offsets.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { buildOutline, sectionTitleAt } from "../domain/outline/book-outline.js";
import { issueReaderHandle, type ReaderHandle } from "../domain/widget/reader-handle.js";
import { QUOTE_CHARS, quoteAt } from "../domain/widget/reader-quote.js";
import type {
  InvalidPlace,
  NoPdf,
  OffsetOutOfRange,
  PageOutOfRange,
  PdfPages,
  ShownBook,
  ShownHighlight,
  ShownPlace,
} from "../domain/widget/reader-text.js";
import { signedOrUnavailable, type SignerUnavailable } from "../domain/widget/widget-handle.js";
import type { BookText, BookTextError, BookTextSource } from "./ports/book-text.js";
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
  /** A short quote the Reader marks on the opened page; never searched for here, never saved (#718). */
  highlight?: string | undefined;
  /** The tool call's signal, for the Book text's conversion. */
  signal?: AbortSignal | undefined;
}

/** The Book opened, and the Reader's Handle; a Signer that cannot sign costs the Reader, not the result. */
export interface ShowBookResult extends ShownBook, ShownPlace, ShownHighlight {
  handle: Result<string, SignerUnavailable>;
}

/** What stops the Book from opening once the Library is chosen. */
type ShowInError = BookTextError | NoPdf | PageOutOfRange | OffsetOutOfRange | InvalidPlace;

export type ShowBookError = ContentServerError | LibraryNotFound | InvalidPlace | InLibrary<ShowInError>;

export async function showBook(
  ports: ShowBookPorts,
  request: ShowBookRequest,
): Promise<Result<ShowBookResult, ShowBookError>> {
  // two places to open at is the request's form, refused before anything is read
  if (request.page !== undefined && request.offset !== undefined) {
    return err({ code: "invalid_input", reason: "page_and_offset" });
  }
  // the quote as the Reader will mark it: trimmed, and a blank one is none
  const highlight = request.highlight?.trim() || undefined;
  const tooLong = refusedHighlight(highlight);
  if (tooLong) return err(tooLong);
  const library = await ports.libraries.resolve({ requested: request.library, purpose: "read" });
  if (!library.ok) return library;
  return inLibrary(library.value, await showIn(ports, library.value, { ...request, highlight }));
}

/** Longer than the limit is the request's form, refused before anything is read (ADR-0051). */
function refusedHighlight(highlight: string | undefined): InvalidPlace | null {
  const length = Array.from(highlight ?? "").length;
  return length > QUOTE_CHARS
    ? { code: "invalid_input", reason: "highlight_too_long", length, max: QUOTE_CHARS }
    : null;
}

/** Reader v1 draws PDF only (ADR-0051). */
const FORMAT = "PDF";

async function showIn(
  ports: ShowBookPorts,
  libraryId: string,
  request: ShowBookRequest,
): Promise<Result<ShowBookResult, ShowInError>> {
  const found = await ports.libraries.bookId(libraryId, request.bookId);
  if (!found.ok) return found;
  const bookId = found.value;
  const book = await ports.server.book(libraryId, bookId);
  if (!book.ok) return book;
  if (!book.value) return err({ code: "book_not_found", id: String(bookId), libraryId });
  const { title, authors, formats } = book.value;
  if (!formats.includes(FORMAT)) return err({ code: "format_not_found", bookId, formats });
  const foreign = foreignText(formats, request);
  if (foreign) return err(foreign);
  const text = await ports.texts.bookText({ libraryId, bookId, format: FORMAT, signal: request.signal });
  const place = placeIn(text, request);
  if (!place.ok) return place;
  // the version the Handle names is the one the bytes tool checks every chunk against (#712)
  const served = await ports.server.formatRange({ libraryId, bookId, format: FORMAT }, { start: 0, length: 1 });
  // a file of no bytes has no page 1 either
  if (!served.ok) {
    const { error } = served;
    return error.code === "invalid_position"
      ? err({ code: "invalid_position", page: place.value.page, pageCount: 0 })
      : err(error);
  }
  const file = { libraryId, bookId, format: FORMAT, version: served.value.version };
  const what = { ...file, ...openedAt(request, place.value.page, text) };
  return ok({
    libraryId,
    book: { id: bookId, title, authors },
    format: FORMAT,
    ...place.value,
    highlight: request.highlight ?? null,
    handle: signedOrUnavailable(() => issueReaderHandle(ports.signer, what)),
  });
}

/** The place the Handle names, for calibre_reader to answer (ADR-0054). */
function openedAt(
  { offset, highlight }: ShowBookRequest,
  page: number,
  book: Result<BookText, BookTextError>,
): Pick<ReaderHandle, "page" | "offset" | "highlight" | "scan"> {
  return {
    page,
    ...(offset !== undefined && { offset }),
    ...(highlight !== undefined && { highlight }),
    // a missing text layer is not cached: saying so here spares converting a scan again
    ...(!book.ok && book.error.code === "no_text_layer" && { scan: true }),
  };
}

/**
 * Why the request's Format or offset is not the PDF's text; null when it is. Without `format` an
 * offset counts in the Format calibre_read_book reads by default, which need not be the PDF.
 */
function foreignText(formats: string[], { format, offset }: ShowBookRequest): InvalidPlace | null {
  if (format !== undefined) {
    return format.toUpperCase() === FORMAT ? null : { code: "invalid_input", reason: "other_format", format, formats };
  }
  if (offset === undefined || chooseExtractFormat(formats) === FORMAT.toLowerCase()) return null;
  return { code: "invalid_input", reason: "other_text", formats };
}

/** The place the Book opens at: the page, and what its Book text says of it. */
type Place = Pick<ShownBook, "page" | "pages"> & ShownPlace;

/** Without the Book text a page still opens, its count unknown; a character offset means nothing then. */
function placeIn(
  book: Result<BookText, BookTextError>,
  { page = 1, offset }: ShowBookRequest,
): Result<Place, BookTextError | PageOutOfRange | OffsetOutOfRange> {
  if (book.ok) return offset === undefined ? placeOfPage(book.value, page) : placeOfOffset(book.value, offset);
  if (offset !== undefined) return book;
  const pages = pagesAt(null, page);
  return pages.ok ? ok({ page, pages: pages.value, offset: null, quote: null, section: null }) : pages;
}

/** The place of a page: its section is the one holding the page's start (#715). */
function placeOfPage({ text, outlineSources }: BookText, page: number): Result<Place, PageOutOfRange> {
  const pages = pagesAt(pdfPageSpans(text), page);
  if (!pages.ok) return pages;
  const start = pages.value?.span.start ?? 0;
  const section = sectionTitleAt(buildOutline(text, outlineSources), start);
  return ok({ page, pages: pages.value, offset: null, quote: null, section });
}

/**
 * The place of an offset: its page, the quote there, and the section holding the character itself,
 * since a section often starts below its page's running header (decided by Artem 2026-12-19, #715).
 */
function placeOfOffset({ text, outlineSources }: BookText, offset: number): Result<Place, OffsetOutOfRange> {
  if (offset < 0 || offset >= text.length) return err({ code: "invalid_position", offset, totalChars: text.length });
  const spans = pdfPageSpans(text);
  const page = pdfPageAt(spans, offset);
  const span = spans[page - 1];
  // unreachable: the offset is in the text, so a page holds it
  if (span === undefined) throw new Error(`No page of the PDF's Book text holds offset ${offset}`);
  const section = sectionTitleAt(buildOutline(text, outlineSources), offset);
  return ok({ page, pages: { count: spans.length, span }, offset, quote: quoteAt(text, offset), section });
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
