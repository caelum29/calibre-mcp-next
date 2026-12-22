// What the Reader's header and sidebar draw (ADR-0051, #716): the Book and its cover, the Outline with
// the PDF page each section starts on, the page count and the file's size; and the few lines
// calibre_reader says of them, which hold no Book text. Pure.
import { bookLine } from "../book/book-line.js";
import type { BookCover, BookSummary } from "../book/book.js";
import type { FenceLongValue } from "../book-text/long-value.js";
import { pdfPageAt, pdfPageSpans } from "../book-text/page-offsets.js";
import { sectionIndexAt, type Outline } from "../outline/book-outline.js";

/** One Outline section as the Reader's sidebar lists it. */
export interface ReaderSection {
  title: string;
  /** Nesting depth, 1 = top level. */
  level: number;
  /** The PDF page it starts on, from 1. */
  page: number;
}

/** The place calibre_show_book opened, as the Reader takes it from calibre_reader (ADR-0054). */
export interface ReaderPlace {
  /** The PDF page, from 1. */
  page: number;
  /** The character offset it was opened at; null by page. */
  offset: number | null;
  /** The title of the section holding the offset; null by page, or when none does. */
  section: string | null;
  /** That section's index in `sections`: two may share a title. */
  sectionIndex: number | null;
  /** The quote for the Reader to mark on the page; null for none. */
  quote: string | null;
}

/** The Book a Reader's Handle names, as its view draws it around the pages. */
export interface ReaderData extends ReaderPlace {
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
  return outline.sections.map(({ title, level, charStart }) => ({ title, level, page: pdfPageAt(spans, charStart) }));
}

/** The section holding the character at `offset`; none without an offset. */
export function sectionHolding(
  outline: Outline,
  offset: number | undefined,
): Pick<ReaderPlace, "section" | "sectionIndex"> {
  const index = offset === undefined ? null : sectionIndexAt(outline, offset);
  return { section: index === null ? null : (outline.sections[index]?.title ?? null), sectionIndex: index };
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
