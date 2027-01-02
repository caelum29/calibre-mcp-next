// A Book as the Read slice's tools describe it: the metadata of one entry in a Library, as
// `/ajax/book` gives it. Later tickets extend this type.
import type { FormatSize } from "./book-files.js";
import type { CalibreDatatype } from "./field-display.js";
import type { LongTextForm } from "./long-text.js";

/** What a custom column holds for one Book: Calibre's own JSON value, null when empty. */
export type FieldValue = string | number | boolean | string[] | null;

/** One custom-column Field of a Book (`#shelf`). The set of them differs between Libraries. */
export interface CustomField {
  /** Lookup name with its `#`, as search expressions write it. */
  key: string;
  /** Column heading as Calibre shows it. */
  name: string;
  /** Calibre's datatype (`text`, `int`, `bool`, `comments`, …); one it adds later reads as text (#430). */
  datatype: CalibreDatatype;
  value: FieldValue;
  /** What separates the values of a column that holds several (`,`, or `&` for names); absent for one. */
  separator?: string;
  /** A series-like column's number for this Book, as the Book's series index (`Classics [2]`); absent when unset. */
  index?: number;
  /** How Calibre interprets a long-text column's value (#472); absent for any other datatype. */
  interpretAs?: LongTextForm;
}

export interface Book {
  /** Numeric book id within its Library. */
  id: number;
  uuid: string;
  title: string;
  authors: string[];
  /** Calibre's stored author sort (`Doyle, Arthur Conan`); absent when it is empty. */
  authorSort?: string;
  /** Formats in upper case (`EPUB`, `PDF`). */
  formats: string[];
  /** Each Format's file size and `mtime` (#491, #915), without a Format Calibre gives no size for. */
  formatSizes?: FormatSize[];
  series?: { name: string; index: number };
  tags: string[];
  /** Stars, 0 to 5 in half steps; 0 when unrated. */
  rating: number;
  /** Calibre's comments: HTML, untrusted (it comes from the web and from files). */
  comments?: string;
  identifiers: Record<string, string>;
  languages: string[];
  publisher?: string;
  /** Publication date as Calibre gives it (ISO timestamp); absent when Calibre has none. */
  published?: string;
  /** ISO timestamp of the last change: any metadata edit moves it. */
  lastModified: string;
  /** ISO timestamp of when the Book was added to the Library: Calibre's `timestamp` (#179). */
  added: string;
  /** Custom-column Fields, in Calibre's column order. */
  customFields: CustomField[];
}

/** What a list of Books shows of each: enough to name it and to ask for it by id. */
export type BookSummary = Pick<Book, "id" | "title" | "authors">;

/** A summary with the Book's version: a Preview binds its Confirmation to it (#34). */
export interface BookVersion extends BookSummary {
  /** ISO timestamp of the Book's last change, as `/ajax/books` gives it. */
  lastModified: string;
  /** The Book's tags in Calibre's order: a bulk tag change merges into them (#243). */
  tags: string[];
}

/** The Fields besides tags that calibre_update_books sets on many Books, as a Book holds them (#246). */
export type SettableFields = Pick<Book, "series" | "rating" | "publisher" | "published" | "languages" | "customFields">;

/**
 * A Book's version with the Fields a bulk update sets (#246) and the date it was added, which a
 * newest-first list shows (#179).
 */
export interface BookSnapshot extends BookVersion, SettableFields, Pick<Book, "added"> {}

/**
 * What the Book summaries read gives: a snapshot with what only the Metadata checks (#456, #458),
 * calibre_find_duplicates (#490) and calibre_find_books' Comments excerpt (#680) read.
 */
export interface BookSummaryRecord
  extends BookSnapshot, Pick<Book, "identifiers" | "comments" | "authorSort" | "formatSizes"> {
  /** Which Book of a uuid search is which (#476); absent when the answer lists none. */
  uuid?: string;
  /** Formats in upper case, as in a Book; absent when the answer lists none. */
  formats?: string[];
}

/** A Book's cover image as Calibre serves it: the bytes and their media type (`image/jpeg`). */
export interface BookCover {
  bytes: Uint8Array;
  mimeType: string;
}
