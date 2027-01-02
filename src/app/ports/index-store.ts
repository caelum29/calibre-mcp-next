// Ports of the Index store (src/adapters/index-store/, ADR-0062): one writes a Book, one finds the candidates of both
// halves. They answer at once, since node:sqlite and the vectors in memory do. They have no fake: tests run the
// adapter on a database in memory.
import type { MadeFrom } from "../../domain/book-text/format-stamp.js";
import type { Chunk } from "../../domain/index-text/chunks.js";
import type { BookMetadataText } from "../../domain/index-text/metadata-text.js";
import type { LanguageId } from "../../domain/language/language-pack.js";
import type { BookPlaces } from "../../domain/outline/place.js";
import type { Hit } from "../../domain/ranking/hits.js";
import type { StemmedQuery } from "../../domain/ranking/keyword-match.js";

/** A Chunk with what the two halves find it by. */
export interface IndexedChunk extends Chunk {
  stems: string;
  vector: Float32Array;
}

/** The metadata text of a Book with what finds it, and the Book's `last_modified` it was made from. */
export interface IndexedMetadata extends BookMetadataText {
  stems: string;
  vector: Float32Array;
  lastModified: string;
}

/** The rules a Book was made by: when one of them changes, a run repairs what it made (ADR-0066). */
export interface IndexedVersions {
  textRules: number;
  outlineRules: number;
  figureRules: number;
  chunkRules: number;
  stems: string;
  /** Of the library that ran the model: a record, which makes no Book outdated. */
  modelLibrary: string;
}

/** One Book as the Index holds it. */
export interface IndexedBook {
  bookId: number;
  title: string;
  authors: readonly string[];
  /** Of publication; null when Calibre has none. */
  year: number | null;
  /** Of its text; undefined when the text has none that is known. */
  language?: LanguageId | undefined;
  /** The Format its text was read from, lower case. */
  format: string;
  madeFrom: MadeFrom;
  textFingerprint: string;
  versions: IndexedVersions;
  places: BookPlaces;
  /** Of title and authors: a query that names a Book finds its Chunks. */
  nameStems: string;
  metadata: IndexedMetadata;
  chunks: readonly IndexedChunk[];
}

/** Writes Books into the Index of a Library. */
export interface BookWriter {
  /** Puts `book` in the place of what the Index held of it, all of it or, when it throws, nothing. */
  replaceBook(libraryId: string, book: IndexedBook): void;
  /** Removes every row of these Books; one the Index does not hold is no failure. */
  removeBooks(libraryId: string, bookIds: readonly number[]): void;
}

/** What is ranked: every Book of the Library or some of them, each by its best Chunk, or the Chunks of one Book. */
export type SearchScope = "library" | { bookIds: readonly number[] } | { bookId: number };

/** What a hit says of its Book; the hits of one Book share it. */
export interface FoundBook {
  title: string;
  authors: string[];
  /** Of publication; null when Calibre has none. */
  year: number | null;
  /** Lower case. */
  format: string;
  /** When it is not the server's, an offset of the hit may have moved. */
  textRulesVersion: number;
  places: BookPlaces;
}

/** A Chunk that one half found; `text` holds its Figure markers. */
export interface FoundChunk extends Hit, Pick<Chunk, "charStart" | "charEnd" | "marked" | "cleanText"> {
  book: FoundBook;
}

/** In how many Books a word of a query occurs. */
export interface WordCount {
  word: string;
  books: number;
}

/** Finds Chunks by both halves of Hybrid ranking, best first. */
export interface CandidateSearch {
  /** By the cosine with the vector of a question; `depth` counts Books, or Chunks inside one Book. */
  findByVector(libraryId: string, search: { scope: SearchScope; vector: Float32Array; depth: number }): FoundChunk[];
  /** By the words of a query; nothing when it has none to search for. */
  findByWords(libraryId: string, search: { scope: SearchScope; query: StemmedQuery; depth: number }): FoundChunk[];
  /** For each word of the query, how many Books in the scope have it in their text, title or authors. An identifier (`c++`) is counted in the text only. */
  countWords(libraryId: string, search: { scope: SearchScope; query: StemmedQuery }): WordCount[];
  /** The languages the Books were stemmed in, which decide how a query is; undefined for a Book without one. */
  languages(libraryId: string): Set<LanguageId | undefined>;
}
