// Use-case: what the Reader draws around the pages of the Book its Handle names (ADR-0051, #716): the
// title, authors and cover, the Outline with each section's PDF page, the page count, the file's size and
// the place opened (ADR-0054). A file that changed since calibre_show_book is refused, as its chunks are.
import type { BookNotFound } from "../domain/book/book-details.js";
import type { FormatFile } from "../domain/book/format-range.js";
import { pdfPageSpans } from "../domain/book-text/page-offsets.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { buildOutline } from "../domain/outline/book-outline.js";
import { sectionHolding, sectionPages, type ReaderData } from "../domain/widget/reader-data.js";
import {
  readerFileOf,
  readReaderHandle,
  type InReaderFile,
  type ReaderHandle,
} from "../domain/widget/reader-handle.js";
import { readerQuote } from "../domain/widget/reader-quote.js";
import type { ReaderFileChanged } from "../domain/widget/reader-text.js";
import type { InvalidHandle } from "../domain/widget/widget-handle.js";
import type { BookText, BookTextError, BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type { Signer } from "./ports/runtime.js";

export interface ReaderDataPorts {
  server: Pick<ContentServer, "book" | "formatRange" | "coverThumbnail">;
  texts: BookTextSource;
  signer: Signer;
}

export interface ReaderDataRequest {
  handle: string;
  /** The tool call's signal, for the Book text's conversion. */
  signal?: AbortSignal | undefined;
}

/** What stops the Book a valid Handle names from being described. */
type FileError = ContentServerError | ReaderFileChanged | BookNotFound;

export type ReaderDataError = InvalidHandle | InReaderFile<FileError>;

export async function readerData(
  ports: ReaderDataPorts,
  request: ReaderDataRequest,
): Promise<Result<ReaderData, ReaderDataError>> {
  const handle = readReaderHandle(ports.signer, request.handle);
  if (!handle.ok) return handle;
  const { libraryId, bookId } = handle.value;
  const found = await dataOf(ports, handle.value, request.signal);
  return found.ok ? found : err({ ...found.error, libraryId, bookId });
}

async function dataOf(
  ports: ReaderDataPorts,
  handle: ReaderHandle,
  signal: AbortSignal | undefined,
): Promise<Result<ReaderData, FileError>> {
  const file = readerFileOf(handle);
  // the Handle's version first: nothing of a file that changed since is answered
  const served = await sizeAtVersion(ports, file, handle.version);
  if (!served.ok) return served;
  const { libraryId, bookId, format } = file;
  const book = await ports.server.book(libraryId, bookId);
  if (!book.ok) return book;
  if (!book.value) return err({ code: "book_not_found", id: String(bookId), libraryId });
  const { title, authors } = book.value;
  // a scan has no text to convert it for
  const text = handle.scan ? null : await ports.texts.bookText({ libraryId, bookId, format, signal });
  const cover = await ports.server.coverThumbnail(libraryId, bookId);
  return ok({
    libraryId,
    book: { id: bookId, title, authors },
    format,
    ...outlineOf(text, handle.offset),
    page: handle.page,
    offset: handle.offset ?? null,
    ...readerQuote(handle, text?.ok ? text.value.text : null),
    totalSize: served.value,
    cover: (cover.ok && cover.value) || null,
  });
}

/** The file's size, once it is still the version the Handle names. */
async function sizeAtVersion(
  ports: ReaderDataPorts,
  file: FormatFile,
  version: string,
): Promise<Result<number, ContentServerError | ReaderFileChanged>> {
  const changed = err<ReaderFileChanged>({ code: "invalid_handle", reason: "file_changed" });
  const range = await ports.server.formatRange(file, { start: 0, length: 1 });
  // a file with no first byte is not the one a Handle was issued for
  if (!range.ok) return range.error.code === "invalid_position" ? changed : err(range.error);
  return range.value.version === version ? ok(range.value.totalSize) : changed;
}

type FromText = Pick<ReaderData, "pageCount" | "pageStarts" | "sections" | "section" | "sectionIndex">;

/** Without its Book text a Book still has its header: no page count, no Outline and no section. */
function outlineOf(book: Result<BookText, BookTextError> | null, offset: number | undefined): FromText {
  if (!book?.ok) return { pageCount: null, pageStarts: [], sections: [], section: null, sectionIndex: null };
  const { text, outlineSources } = book.value;
  const pageStarts = pdfPageSpans(text).map((span) => span.start);
  const outline = buildOutline(text, outlineSources);
  return {
    pageCount: pageStarts.length,
    pageStarts,
    sections: sectionPages(text, outline),
    ...sectionHolding(outline, offset),
  };
}

/** readerData bound to its ports: what the tool injects (ADR-0021). */
export type ReadReaderData = (request: ReaderDataRequest) => Promise<Result<ReaderData, ReaderDataError>>;

/** Binds readerData to its ports; the Slice module calls it through provideOverPorts. */
export const createReaderData =
  (ports: ReaderDataPorts): ReadReaderData =>
  (request) =>
    readerData(ports, request);

/** DI token for {@link ReadReaderData}. */
export const READER_DATA = Symbol("ReaderData");
