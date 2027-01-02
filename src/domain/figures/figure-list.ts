// The Figures of one Book, as calibre_list_figures reports them, a page at a time.
import type { InvalidCursor } from "../kernel/cursor.js";
import type { Place } from "../outline/place.js";

/** One Figure of the list, with the Place of its Caption: a Figure with no place in the Book text has its page alone. */
export interface ListedFigure extends Place {
  /** Names this Figure in another call, without the Book or the Format. */
  handle: string;
  label: string;
  /** Cut with `…` when it is long; empty when the Book prints a label alone. */
  caption: string;
  /** Where it stands in the Book text; null when it has no place there. */
  offset: number | null;
}

/** The part of the Book text a list is narrowed to, `[start, end)`; a bound left out does not narrow. */
export interface FigureRange {
  start?: number | undefined;
  end?: number | undefined;
}

export interface FigureList {
  libraryId: string;
  bookId: number;
  /** Lower case. */
  format: string;
  range: FigureRange;
  /** How many Figures the list has, on all its pages. */
  total: number;
  /** In a narrowed list, how many Figures of the Format it leaves out as they have no place; else null. */
  withoutPlace: number | null;
  /** How many images of the whole Format have no Caption; they are never listed. */
  uncaptioned: number;
  /** Number of the first Figure on this page, from 1; 0 when there is none. */
  first: number;
  figures: ListedFigure[];
  /** Continues after the last Figure on this page; null on the last page. */
  nextCursor: string | null;
}

/** Why calibre_list_figures refused a Cursor: also another list's, or one of a text that changed. */
export type InvalidFigureCursor = InvalidCursor<"other_list" | "text_changed">;

/** No Figures to list: the Format asked for never has any, or the Book lacks the one that has. */
export type NoFigureFormat =
  | { code: "format_not_found"; reason: "format_without_figures"; format: string }
  | { code: "format_not_found"; reason: "book_without_pdf"; bookId: number; formats: string[] };
