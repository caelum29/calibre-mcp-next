// The Widgets' views of their Books and the text of the tools around them (ADR-0010, ADR-0012): the
// Cover board's Books, the Book card's details with its download links, and the find and get results
// with the widget_handle line a Widget reads. A client that shows only text still gets every fact. Pure.
import type { BookCover } from "../book/book.js";
import { COMMENTS_LABEL, formatBookDetails, longTextsLines, type BookDetails } from "../book/book-details.js";
import { fenceLongValues } from "../book-text/long-value.js";
import type { UntrustedFence } from "../book-text/untrusted-fence.js";
import { bookFilesLines, downloadLines, type BookDetailsWithFiles, type FormatDownload } from "../book/book-files.js";
import { formatFoundBooks, type FoundBooks } from "../book/found-books.js";
import { includeNudge } from "../book/include.js";
import { describeSharedError, type SharedError } from "../diagnosis/shared-error.js";
import { oneLine } from "../kernel/one-line.js";
import { widgetHandleLine, type InvalidHandle } from "./widget-handle.js";

/** One Book on the Cover board. */
export interface BoardBook {
  id: number;
  title: string;
  authors: string[];
  /** The Book's page in Calibre's web UI. */
  link: string;
  /** The cover thumbnail; null without one, or when it could not be fetched. */
  cover: BookCover | null;
}

/** The Books a Cover board's handle names, in its order. */
export interface CoverBoardView {
  libraryId: string;
  label: string | null;
  books: BoardBook[];
}

/** What the Book card shows. */
export interface BookCardView {
  details: BookDetails;
  downloads: FormatDownload[];
  /** The Book's Comments as plain text; left out when it has none. */
  comments?: string | undefined;
  /** The cover thumbnail; null without one, or when it could not be fetched. */
  cover: BookCover | null;
}

const books = (n: number): string => (n === 1 ? "1 Book" : `${n} Books`);

function boardLine(book: BoardBook): string {
  const authors = book.authors.length > 0 ? ` — ${oneLine(book.authors.join(", "))}` : "";
  const cover = book.cover === null ? " (no cover)" : "";
  return `- Book ${book.id}: ${oneLine(book.title)}${authors}${cover}. Open in Calibre: ${book.link}`;
}

export function formatCoverBoard(board: CoverBoardView): string {
  const label = board.label === null ? "" : ` for ${oneLine(board.label)}`;
  const heading = `Cover board${label} in Library ${board.libraryId}: ${books(board.books.length)}.`;
  return [heading, ...board.books.map(boardLine)].join("\n");
}

/**
 * The Book card's text: the details calibre_get_book gives, a download link per Format, then the Comments.
 * They stand without an Untrusted fence: the tool is app-only, so no model reads them here.
 */
export function formatBookCard(card: Omit<BookCardView, "cover">): string {
  const comments = card.comments === undefined ? [] : [COMMENTS_LABEL, card.comments];
  return [formatBookDetails(card.details), ...downloadLines(card.downloads), ...comments].join("\n");
}

/**
 * calibre_find_books' text with, before its last line, the line that names `include` (#678) and then
 * the Cover board's handle, so the page still ends with its cursor or "This is the last page." A page
 * that lists no Book gets no handle. `includePassed` is whether the call itself had an `include`.
 */
export function formatFoundBooksWithHandle(
  found: FoundBooks,
  limit: number,
  { handle, fence, includePassed }: { handle: string | null; fence: UntrustedFence; includePassed: boolean },
): string {
  const lines = formatFoundBooks(found, limit, fence).split("\n");
  lines.splice(-1, 0, ...includeNudge(found, includePassed));
  if (handle !== null) lines.splice(-1, 0, widgetHandleLine(handle));
  return lines.join("\n");
}

/**
 * calibre_get_book's text: the details, the download links and the Data files (#183), the Book card's
 * handle (none when no handle could be signed), then the Book's long text, fenced, last (#472).
 */
export function formatBookDetailsWithHandle(
  details: BookDetailsWithFiles,
  handle: string | null,
  fence: UntrustedFence,
): string {
  const fields = formatBookDetails(
    details,
    fenceLongValues((text) => fence.wrap(text)),
  );
  return [
    fields,
    ...bookFilesLines(details),
    ...(handle === null ? [] : [widgetHandleLine(handle)]),
    ...longTextsLines(details.longTexts, fence, fields.includes(fence.open)),
  ].join("\n");
}

/** What a Widget tool's failure tells: a handle to get again, or a shared failure. */
export function describeWidgetError(error: InvalidHandle | SharedError): string {
  return error.code === "invalid_handle" ? describeInvalidHandle(error) : describeSharedError(error);
}

/** What calibre_open_book says it opened. */
export function formatOpenedBook(opened: { libraryId: string; bookId: number; format: string; url: string }): string {
  return `Opened Book ${opened.bookId} (${opened.format}) of Library ${opened.libraryId} in the Calibre viewer: ${opened.url}`;
}

/** The Book lacks the Format the Open button named, or has none. */
export function describeFormatNotFound(error: { bookId: number; format: string | null; formats: string[] }): string {
  if (error.formats.length === 0) return `Book ${error.bookId} has no Format to open in the Calibre viewer.`;
  return `Book ${error.bookId} has no ${error.format ?? ""} Format; it has ${error.formats.join(", ")}.`;
}

/** The Calibre viewer could not be launched on this computer. */
export function describeViewerUnavailable(error: { reason: string }): string {
  return (
    `Could not open the Calibre viewer: ${error.reason}. Is Calibre installed on this computer? ` +
    "Its installer registers the calibre:// links the viewer opens."
  );
}

export function describeInvalidHandle(_error: InvalidHandle): string {
  return (
    "This widget_handle was not issued by this server, was changed, or names more than one Book for the Book card. " +
    "Call calibre_find_books or calibre_get_book again and pass the widget_handle its result gives."
  );
}
