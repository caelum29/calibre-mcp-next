// What the Reader's header and sidebar draw (ADR-0051, #716): the Book and its cover, the Outline with
// the PDF page each section starts on, the page count and the file's size; and the few lines
// calibre_reader says of them, which hold no Book text. Pure.
import { bookLine } from "../book/book-line.js";
import type { BookCover, BookSummary } from "../book/book.js";
import type { FenceLongValue } from "../book-text/long-value.js";
import { pageLabelAt, placeAt, type BookPlaces } from "../outline/place.js";
import type { ReaderQuote } from "./reader-quote.js";

/** One Outline section as the Reader's sidebar lists it. */
export interface ReaderSection {
  title: string;
  /** Nesting depth, 1 = top level. */
  level: number;
  /** The PDF page it starts on, from 1. */
  page: number;
}

/** The place calibre_show_book opened, as the Reader takes it from calibre_reader (ADR-0054). */
export interface ReaderPlace extends ReaderQuote {
  /** The PDF page, from 1. */
  page: number;
  /** The character offset it was opened at; null by page. */
  offset: number | null;
  /** The title of the section holding the offset; null by page, or when none does. */
  section: string | null;
  /** That section's index in `sections`: two may share a title. */
  sectionIndex: number | null;
}

/** The Book a Reader's Handle names, as its view draws it around the pages. */
export interface ReaderData extends ReaderPlace {
  libraryId: string;
  book: BookSummary;
  format: string;
  /** Null, and `pageStarts` and `sections` empty, when the PDF's Book text could not be had or has no page breaks. */
  pageCount: number | null;
  /** Where each page starts in the PDF's Book text, page 1 first: what the Reader state gives as an offset (#719). */
  pageStarts: number[];
  /** The file's size in bytes. */
  totalSize: number;
  sections: ReaderSection[];
  cover: BookCover | null;
}

/** What the Reader draws of its PDF's Book text: the pages, and the Outline with the place on it. */
export type ReaderOutline = Pick<ReaderData, "pageCount" | "pageStarts" | "sections" | "section" | "sectionIndex">;

/**
 * The {@link ReaderOutline} of a Book text opened at `offset`, if at one. All of it is empty without the
 * places or their pages: the sidebar opens a section at its page, so it cannot list one without it.
 */
export function readerOutline(places: BookPlaces | null, offset: number | undefined): ReaderOutline {
  if (!places?.pageStarts) return { pageCount: null, pageStarts: [], sections: [], section: null, sectionIndex: null };
  const { sections, pageStarts } = places;
  const held = offset === undefined ? null : placeAt(places, offset).section;
  return {
    pageCount: pageStarts.length,
    pageStarts,
    sections: sections.map(({ title, level, charStart }) => ({
      title,
      level,
      page: pageLabelAt(pageStarts, charStart),
    })),
    section: held?.label.at(-1) ?? null,
    sectionIndex: held?.index ?? null,
  };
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
