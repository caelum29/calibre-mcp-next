// Ports of the Index store (src/adapters/index-store/, ADR-0062). They answer at once, since node:sqlite and the vectors
// in memory do, and as a Result, since any call may meet a file that is gone, locked or damaged since the last one. They
// have no fake: tests run the adapter on a database in memory.
import type { MadeFrom } from "../../domain/book-text/format-stamp.js";
import type { Chunk } from "../../domain/index-text/chunks.js";
import type { BookMetadataText } from "../../domain/index-text/metadata-text.js";
import type { IndexError } from "../../domain/index-file/index-error.js";
import type { WriterClaimState } from "../../domain/index-file/writer-claim.js";
import type { Result } from "../../domain/kernel/result.js";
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

/** Who asks for the Writer's claim, and for how much work. */
export interface ClaimRequest {
  /** What writes, as another process is told, such as `index build`. */
  writer: string;
  booksTotal: number;
}

/**
 * The right to write into the Index of one Library (GLOSSARY: Writer's claim). A write checks it in its own transaction:
 * once another process took the claim over, every write answers `index_busy` and changes nothing.
 */
export interface WriterClaim {
  /** Puts `book` in the place of what the Index held of it: all of it, or nothing. */
  replaceBook(book: IndexedBook): Result<void, IndexError>;
  /** Removes every row of these Books; one the Index does not hold is no failure. */
  removeBooks(bookIds: readonly number[]): Result<void, IndexError>;
  /** How many Books the run is through with; others see it from the next heartbeat or commit on. */
  report(booksDone: number): void;
  /** Lets another writer in; nothing can be written through this claim afterwards. */
  release(): void;
}

/** Writes Books into the Index of a Library, one process at a time. */
export interface BookWriter {
  /** Makes the Index when there is none. `index_busy` names the writer that has the claim. */
  claim(libraryId: string, request: ClaimRequest): Result<WriterClaim, IndexError>;
}

/** DI token for {@link BookWriter}. */
export const BOOK_WRITER = Symbol("BookWriter");

/** Says which Books an Index holds. */
export interface IndexedBooks {
  /** Their ids in no order; `index_missing` when there is no Index. */
  bookIds(libraryId: string): Result<number[], IndexError>;
}

/** DI token for {@link IndexedBooks}. */
export const INDEXED_BOOKS = Symbol("IndexedBooks");

/** Says where an Index stands, for a diagnosis. */
export interface IndexStates {
  /** An Index that can be used, with who writes into it; waits less for a lock than a search does. */
  stateOf(libraryId: string): Result<{ writer?: WriterClaimState }, IndexError>;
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
  findByVector(
    libraryId: string,
    search: { scope: SearchScope; vector: Float32Array; depth: number },
  ): Result<FoundChunk[], IndexError>;
  /** By the words of a query; nothing when it has none to search for. */
  findByWords(
    libraryId: string,
    search: { scope: SearchScope; query: StemmedQuery; depth: number },
  ): Result<FoundChunk[], IndexError>;
  /** For each word of the query, how many Books in the scope have it in their text, title or authors. An identifier (`c++`) is counted in the text only. */
  countWords(libraryId: string, search: { scope: SearchScope; query: StemmedQuery }): Result<WordCount[], IndexError>;
  /** The languages the Books were stemmed in, which decide how a query is; undefined for a Book without one. */
  languages(libraryId: string): Result<Set<LanguageId | undefined>, IndexError>;
}
