// What the Reader's tools opened and served, and the text of their results (ADR-0051, ADR-0010):
// calibre_show_book's Book, PDF and page with where that page sits in the PDF's Book text, complete
// without the Reader; calibre_reader_bytes' chunk in one line; and why either refused. Pure.
import { bookLine } from "../book/book-line.js";
import type { BookSummary } from "../book/book.js";
import type { FenceLongValue } from "../book-text/long-value.js";
import type { PageSpan } from "../book-text/page-offsets.js";
import type { Limit } from "../kernel/limit.js";
import { widgetHandleLine } from "./widget-handle.js";

/** The PDF's page count and the opened page's span in its Book text. */
export interface PdfPages {
  count: number;
  span: PageSpan;
}

/** A Book calibre_show_book opened in the Reader. */
export interface ShownBook {
  libraryId: string;
  book: BookSummary;
  /** Always `PDF` in Reader v1 (ADR-0051). */
  format: string;
  page: number;
  /** Null when the PDF's Book text could not be had (no text layer, a failed extraction). */
  pages: PdfPages | null;
}

/** The Book has no PDF, the one Format Reader v1 draws (ADR-0051). */
export interface NoPdf {
  code: "format_not_found";
  bookId: number;
  formats: string[];
}

/** A page the PDF does not have; `pageCount` null when its page count is unknown. */
export interface PageOutOfRange {
  code: "invalid_position";
  page: number;
  pageCount: number | null;
}

/** The file a Reader's Handle names changed since calibre_show_book opened it. */
export interface ReaderFileChanged {
  code: "invalid_handle";
  reason: "file_changed";
}

/** A chunk of a Format file, as calibre_reader_bytes serves it. */
export interface ReaderChunk {
  libraryId: string;
  bookId: number;
  format: string;
  start: number;
  bytes: Uint8Array;
  totalSize: number;
}

/**
 * The bytes one calibre_reader_bytes call serves: at most 512 KiB, so a chunk stays a small result
 * whatever the view asks for (#713); the view asks for less when it pages.
 */
export const READER_CHUNK_LIMIT = { max: 512 * 1024, default: 512 * 1024, min: 1 } as const satisfies Limit;

/** calibre_show_book's text: the Library, the Book, the Format, the page and its read offset, the Handle. */
export function formatShownBook(shown: ShownBook, handle: string | null, fenceLong: FenceLongValue): string {
  return [
    `Showing in the Reader, Library ${shown.libraryId}:`,
    bookLine(shown.book, fenceLong),
    `Format: ${shown.format}`,
    pageLine(shown),
    ...(handle === null ? [] : [widgetHandleLine(handle)]),
  ].join("\n");
}

function pageLine({ format, page, pages }: ShownBook): string {
  if (pages === null) {
    return (
      `${format} page ${page}, page count unknown: the ${format}'s Book text could not be had, ` +
      "so calibre_read_book cannot read this page."
    );
  }
  const { start, end } = pages.span;
  return (
    `${format} page ${page} of ${pages.count}. Its text is offsets ${start} to ${end} of the ${format}'s Book text: ` +
    `calibre_read_book with format=${format} and offset=${start} reads it.`
  );
}

/** calibre_reader_bytes' one line: which bytes of which file, never the bytes. */
export function formatReaderChunk(chunk: ReaderChunk): string {
  return (
    `${chunk.bytes.length} bytes from byte ${chunk.start} of ${chunk.totalSize}: ` +
    `Book ${chunk.bookId}'s ${chunk.format} in Library ${chunk.libraryId}.`
  );
}

export function describeNoPdf(error: NoPdf): string {
  const has = error.formats.length === 0 ? "no Format" : error.formats.join(", ");
  return (
    `Book ${error.bookId} has no PDF; it has ${has}. The Reader shows PDF only for now: ` +
    "read the Book's text with calibre_read_book instead."
  );
}

export function describePageOutOfRange(error: PageOutOfRange): string {
  if (error.pageCount === null) {
    return `Page ${error.page} is not a page: pages start at 1. Call calibre_show_book with page 1 or more.`;
  }
  return (
    `The PDF has ${error.pageCount} pages; page ${error.page} is not one of them. ` +
    `Call calibre_show_book with a page from 1 to ${error.pageCount}.`
  );
}

export function describeRangePastEnd(error: { totalSize: number }): string {
  return `The file has ${error.totalSize} bytes; ask for a start below ${error.totalSize}.`;
}

/** Calibre served the PDF with no bytes at all: nothing to draw. */
export function describeEmptyPdf(): string {
  return "The Book's PDF file has no bytes, so the Reader has nothing to show. Check the PDF in Calibre.";
}

export function describeReaderFileChanged(_error: ReaderFileChanged): string {
  return "The Book's file changed since it was opened. Call calibre_show_book again to open the Book anew.";
}

export function describeInvalidReaderHandle(): string {
  return (
    "This handle was not issued by calibre_show_book on this server, or was changed. " +
    "Call calibre_show_book again and pass the widget_handle its result gives."
  );
}

/** The URI a chunk's embedded resource carries: which file it is of; nothing serves it. */
export const readerFileUri = (chunk: Pick<ReaderChunk, "libraryId" | "bookId" | "format">): string =>
  `calibre-mcp://reader/${encodeURIComponent(chunk.libraryId)}/${chunk.bookId}/${chunk.format}`;
