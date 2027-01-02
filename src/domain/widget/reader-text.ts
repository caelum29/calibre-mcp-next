// What the Reader's tools opened and served, and the text of their results (ADR-0051, ADR-0010):
// calibre_show_book's Book, PDF and page with where that page sits in the PDF's Book text, complete
// without the Reader; calibre_reader_bytes' chunk in one line; and why either refused. Pure.
import { bookLine } from "../book/book-line.js";
import type { BookSummary } from "../book/book.js";
import type { FormatFile } from "../book/format-range.js";
import { chooseExtractFormat } from "../book-text/extract-format.js";
import { describeExtractionError, type ExtractionError } from "../book-text/extraction-error.js";
import type { FenceLongValue } from "../book-text/long-value.js";
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import type { Limit } from "../kernel/limit.js";
import type { PageSpan } from "../outline/place.js";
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
  /** Null when the PDF's Book text could not be had (no text layer, a failed extraction) or has no page breaks. */
  pages: PdfPages | null;
  /** Set when `pages` is null for want of page breaks: calibre_read_book reads the Book text all the same. */
  noPageBreaks?: boolean;
}

/** What calibre_show_book says of the place besides its page (#715). */
export interface ShownPlace {
  /** The character offset the Book was opened at; null when it was opened by page. */
  offset: number | null;
  /** The Book text at `offset`, for the Reader to mark on the page (#718). */
  quote: string | null;
  /** The title of the Outline section of the place; null without an Outline or before its first section. */
  section: string | null;
}

/** The quote calibre_show_book was asked to have the Reader mark on the opened page (#718). */
export interface ShownHighlight {
  /** What the model passed, trimmed; null without one. The server never searches the Book text for it. */
  highlight: string | null;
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

/** A character offset the PDF's Book text does not have. */
export interface OffsetOutOfRange {
  code: "invalid_position";
  offset: number;
  totalChars: number;
}

/** An offset of a Book text without page breaks: it stands on a page nobody knows. */
export interface OffsetWithoutPage {
  code: "invalid_position";
  reason: "no_page_breaks";
}

/** A place calibre_show_book cannot take: two places at once, a Format but PDF, or an offset of another's text. */
export type InvalidPlace =
  | { code: "invalid_input"; reason: "page_and_offset" }
  | { code: "invalid_input"; reason: "highlight_too_long"; length: number; max: number }
  | { code: "invalid_input"; reason: "other_text"; formats: string[] }
  | { code: "invalid_input"; reason: "other_format"; format: string; formats: string[] };

/** The file a Reader's Handle names changed since calibre_show_book opened it. */
export interface ReaderFileChanged {
  code: "invalid_handle";
  reason: "file_changed";
}

/** A chunk of a Format file, as calibre_reader_bytes serves it. */
export interface ReaderChunk extends FormatFile {
  start: number;
  bytes: Uint8Array;
  totalSize: number;
}

/**
 * The bytes one calibre_reader_bytes call serves: at most 512 KiB, so a chunk stays a small result
 * whatever the view asks for (#713); the view asks for less when it pages.
 */
export const READER_CHUNK_LIMIT = { max: 512 * 1024, default: 512 * 1024, min: 1 } as const satisfies Limit;

/** calibre_show_book's text: the Library, the Book, the Format, the page, its place's lines, the highlight, the Handle. */
export function formatShownBook(
  shown: ShownBook & Partial<ShownHighlight> & Partial<ShownPlace> & { placeLines?: readonly string[] },
  handle: string | null,
  fenceLong: FenceLongValue,
): string {
  return [
    `Showing in the Reader, Library ${shown.libraryId}:`,
    bookLine(shown.book, fenceLong),
    `Format: ${shown.format}`,
    pageLine(shown),
    ...(shown.placeLines ?? []),
    ...formatMarkLines(shown.highlight ?? null, shown.quote ?? null),
    ...(handle === null ? [] : [widgetHandleLine(handle)]),
  ].join("\n");
}

/** The section of the place and, for an offset, the quote there: Book text, so inside the fence. */
export function formatPlaceLines({ section, offset, quote }: ShownPlace, fence: UntrustedFence): string[] {
  const opened = quote === null ? `Opened at offset ${offset}.` : `Opened at offset ${offset}, where the text reads:`;
  return [
    ...(section === null && quote === null ? [] : [UNTRUSTED_FENCE_LEGEND]),
    ...(section === null ? [] : ["Section:", fence.wrap(section)]),
    ...(offset === null ? [] : [opened]),
    ...(quote === null ? [] : [fence.wrap(quote)]),
  ];
}

/**
 * What the Reader is to mark. The model's highlight as one JSON string, so a line break in it cannot start
 * a line of its own, and that the server did not search for it: it is the model's own argument, so it needs
 * no fence. Without one, the Book text at the offset, which the place's lines have just quoted.
 */
function formatMarkLines(highlight: string | null, quote: string | null): string[] {
  if (highlight === null) {
    return quote === null ? [] : ["The Reader will mark these words on this page if it finds them there."];
  }
  return [
    `Highlight: ${JSON.stringify(highlight)}`,
    "The Reader will mark it on this page if the page's text holds it; the server did not search for it.",
  ];
}

function pageLine({ format, page, pages, noPageBreaks }: ShownBook): string {
  if (noPageBreaks) {
    return (
      `${format} page ${page}, page count unknown: the ${format}'s Book text has no page breaks, ` +
      `so where a page starts in it is not known. calibre_read_book with format=${format} reads the text.`
    );
  }
  if (pages === null) {
    return (
      `${format} page ${page}, page count unknown: the ${format}'s Book text could not be had, ` +
      "so calibre_read_book cannot read this page."
    );
  }
  const { start, end } = pages.span;
  return (
    `${format} page ${page} of ${pages.count}. Its text runs from offset ${start} up to offset ${end}, not included, ` +
    `of the ${format}'s Book text: ` +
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

export function describeOffsetOutOfRange({ offset, totalChars }: OffsetOutOfRange): string {
  return (
    `The PDF's Book text has ${totalChars} characters; offset ${offset} is not in it. ` +
    `Call calibre_show_book with an offset from 0 to ${totalChars - 1}, or with a page.`
  );
}

export function describeOffsetWithoutPage(): string {
  return (
    "This PDF's text has no page breaks, so the page of an offset is not known. " +
    "Call calibre_show_book with page instead of offset."
  );
}

/** An offset on a PDF without Book text: the cause, and that the place can still be opened by page. */
export function describeOffsetWithoutText(error: ExtractionError): string {
  return (
    `${describeExtractionError(error)} The Reader opens PDF only, so read another Format with calibre_read_book. ` +
    "A PDF page may still open: call calibre_show_book with page instead of offset."
  );
}

export function describeInvalidPlace(error: InvalidPlace): string {
  if (error.reason === "page_and_offset") {
    return (
      "Pass either page or offset, not both. Call calibre_show_book again with page (a PDF page) " +
      "or with offset (a character of the PDF's Book text)."
    );
  }
  if (error.reason === "highlight_too_long") {
    return (
      `The highlight is ${error.length} characters; the limit is ${error.max} characters. ` +
      "Call calibre_show_book again with a shorter quote, a sentence or less."
    );
  }
  const has = `This Book has ${error.formats.join(", ")}`;
  if (error.reason === "other_format") {
    return (
      `The Reader opens the PDF only, not ${error.format}. ${has}. ` +
      "Call calibre_show_book with format=PDF and an offset of the PDF's Book text, or with a page."
    );
  }
  const counted = chooseExtractFormat(error.formats)?.toUpperCase();
  return (
    `${has}, and without format an offset counts in the ${counted}'s text, not the PDF's. ` +
    "Get the offset from calibre_search_in_book or calibre_get_book_outline with format=PDF, " +
    "then call calibre_show_book with that offset and format=PDF."
  );
}

export function describePageOutOfRange(error: PageOutOfRange): string {
  if (error.pageCount === null) {
    return `Page ${error.page} is not a page: pages start at 1. Call calibre_show_book with page 1 or more.`;
  }
  // a file Calibre serves with no bytes: no page to ask for instead
  if (error.pageCount === 0) {
    return "The Book's PDF file has no bytes, so the Reader has no page to show. Read the Book's text with calibre_read_book.";
  }
  return (
    `The PDF has ${error.pageCount} pages; page ${error.page} is not one of them. ` +
    `Call calibre_show_book with a page from 1 to ${error.pageCount}.`
  );
}

export function describeRangePastEnd(error: { totalSize: number }): string {
  return `The file has ${error.totalSize} bytes; ask for a start below ${error.totalSize}.`;
}

export function describeReaderFileChanged(): string {
  return "The Book's file changed since it was opened. Call calibre_show_book again to open the Book anew.";
}

export function describeInvalidReaderHandle(): string {
  return (
    "This handle was not issued by calibre_show_book on this server, or was changed. " +
    "Call calibre_show_book again and pass the widget_handle its result gives."
  );
}

/** The URI a chunk's embedded resource carries: which file it is of; nothing serves it. */
export const readerFileUri = (file: FormatFile): string =>
  `calibre-mcp://reader/${encodeURIComponent(file.libraryId)}/${file.bookId}/${file.format}`;
