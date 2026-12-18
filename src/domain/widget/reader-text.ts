// What calibre_show_book opened and the text of its result (ADR-0051, ADR-0010): the Book, its PDF,
// the page and where that page sits in the PDF's Book text, complete without the Reader. Pure.

/** The opened page's place in the PDF's Book text: what calibre_read_book reads it from. */
export interface PageSpan {
  /** The offset of the page's first character. */
  start: number;
  /** The offset just past its last character, before the page break. */
  end: number;
}

/** The PDF's page count and the opened page's span; null when the PDF's Book text could not be had. */
export interface PdfPages {
  count: number;
  span: PageSpan;
}

/** A Book calibre_show_book opened in the Reader. */
export interface ShownBook {
  libraryId: string;
  book: { id: number; title: string; authors: string[] };
  /** Always `PDF` in Reader v1 (ADR-0051). */
  format: string;
  page: number;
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
