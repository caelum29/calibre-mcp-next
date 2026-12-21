// What the Reader's header and sidebar draw (ADR-0051, #716): the Book and its cover, the Outline with
// the PDF page each section starts on, the page count and the file's size; and the few lines
// calibre_reader says of them, which hold no Book text. Pure.
import { bookLine } from "../book/book-line.js";
import type { BookCover, BookSummary } from "../book/book.js";
import type { FenceLongValue } from "../book-text/long-value.js";
import { pdfPageAt, pdfPageSpans } from "../book-text/page-offsets.js";
import type { Outline } from "../outline/book-outline.js";

/** One Outline section as the Reader's sidebar lists it. */
export interface ReaderSection {
  title: string;
  /** Nesting depth, 1 = top level. */
  level: number;
  /** The PDF page it starts on, from 1. */
  page: number;
}

/** The Book a Reader's Handle names, as its view draws it around the pages. */
export interface ReaderData {
  libraryId: string;
  book: BookSummary;
  format: string;
  /** Null, and `pageStarts` and `sections` empty, when the PDF's Book text could not be had. */
  pageCount: number | null;
  /** Where each page starts in the PDF's Book text, page 1 first: what the Reader state gives as an offset (#719). */
  pageStarts: number[];
  /** The file's size in bytes. */
  totalSize: number;
  sections: ReaderSection[];
  cover: BookCover | null;
}

/** The sections of the Outline of a PDF's Book text, each with the page it starts on. */
export function sectionPages(text: string, outline: Outline): ReaderSection[] {
  const spans = pdfPageSpans(text);
  const visible = /\S/g;
  // a heading the detector found starts at the page break before it, so its page is that of its first visible
  // character; a bookmark's start is its page already, which may hold no text (a plate)
  const detected = outline.source === "chapters";
  return outline.sections.map(({ title, level, charStart }) => {
    visible.lastIndex = charStart;
    const at = detected ? (visible.exec(text)?.index ?? charStart) : charStart;
    return { title, level, page: pdfPageAt(spans, at) };
  });
}

/** calibre_reader's text: the Library, the Book, the file and what the header and sidebar have. */
export function formatReaderData(data: ReaderData, fenceLong: FenceLongValue): string {
  const { libraryId, book, format, pageCount, totalSize, sections, cover } = data;
  const pages = pageCount === null ? "page count unknown" : `${pageCount} pages`;
  return [
    `Reader data, Library ${libraryId}:`,
    bookLine(book, fenceLong),
    `Format: ${format}, ${pages}, ${totalSize} bytes.`,
    `Outline: ${sections.length} sections. Cover: ${cover === null ? "no" : "yes"}.`,
  ].join("\n");
}
