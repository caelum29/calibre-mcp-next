// The text of the Widget tools' results (ADR-0010): the Cover board's Books and the Book card's
// details with its download links. A Widget reads structuredContent; the text says the same, so a
// client that shows only text still gets every fact. Pure.
import { formatBookDetails, type BookDetails } from "../book/book-details.js";
import { oneLine } from "../kernel/one-line.js";
import type { InvalidHandle } from "./widget-handle.js";

/** One Book of a Cover board as its text names it. */
export interface BoardLine {
  id: number;
  title: string;
  authors: string[];
  link: string;
  hasCover: boolean;
}

/** What the Cover board's text says: its Library, label and Books in order. */
export interface BoardText {
  libraryId: string;
  label: string | null;
  books: BoardLine[];
}

const books = (n: number): string => (n === 1 ? "1 Book" : `${n} Books`);

function boardLine(book: BoardLine): string {
  const authors = book.authors.length > 0 ? ` — ${oneLine(book.authors.join(", "))}` : "";
  const cover = book.hasCover ? "" : " (no cover)";
  return `- Book ${book.id}: ${oneLine(book.title)}${authors}${cover}. Open in Calibre: ${book.link}`;
}

export function formatCoverBoard(board: BoardText): string {
  const label = board.label === null ? "" : ` for ${oneLine(board.label)}`;
  return [
    `Cover board${label} in Library ${board.libraryId}: ${books(board.books.length)}.`,
    ...board.books.map(boardLine),
  ].join("\n");
}

/** What the Book card's text says: the details calibre_get_book gives, then a download link per Format. */
export function formatBookCard(card: { details: BookDetails; downloads: { format: string; url: string }[] }): string {
  return [formatBookDetails(card.details), ...card.downloads.map((d) => `Download ${d.format}: ${d.url}`)].join("\n");
}

export function describeInvalidHandle(_error: InvalidHandle): string {
  return (
    "This Widget handle was not issued by this server, was changed, or names more than one Book for a Book card. " +
    "Run calibre_find_books or calibre_get_book again and use the handle its result gives."
  );
}
