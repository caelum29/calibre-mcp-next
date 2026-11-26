// A Book as the Read slice's tools describe it: the metadata of one entry in a Library.
// Grows with the Read tickets that map more of `/ajax/book`; later tickets extend this type.

export interface Book {
  /** Numeric book id within its Library. */
  id: number;
  title: string;
  authors: string[];
  /** Formats in upper case (`EPUB`, `PDF`). */
  formats: string[];
  series?: { name: string; index: number };
  tags: string[];
  /** Stars, 0 to 5; 0 when unrated. */
  rating: number;
  comments?: string;
  identifiers: Record<string, string>;
  languages: string[];
  hasCover: boolean;
  /** ISO timestamp of the last change; the text cache is keyed by it (ADR-0019). */
  lastModified: string;
}

/** What a list of Books shows of each: enough to name it and to ask for it by id. */
export type BookSummary = Pick<Book, "id" | "title" | "authors">;
