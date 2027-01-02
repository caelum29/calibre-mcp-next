// The Index store over node:sqlite (ADR-0062): one Index per Library, its vectors in memory once a search needs them.
import type { DatabaseSync } from "node:sqlite";
import type { BookWriter, CandidateSearch } from "../../app/ports/index-store.js";
import { type LibraryIndex, libraryIndex } from "./sqlite/library-index.js";
import { decodeVector } from "./vector-blob.js";

/** What a test may replace. */
export interface IndexStoreParts {
  decode?: typeof decodeVector;
}

/** Both ports over connections that are opened on first use and kept until `close`. */
export interface SqliteIndexStore extends BookWriter, CandidateSearch {
  close(): void;
}

/** A store that asks `connect` for the Index of a Library (`openIndex`). */
export function createSqliteIndexStore(
  connect: (libraryId: string) => DatabaseSync,
  { decode = decodeVector }: IndexStoreParts = {},
): SqliteIndexStore {
  const open = new Map<string, LibraryIndex>();
  const indexOf = (libraryId: string): LibraryIndex => {
    const index = open.get(libraryId) ?? libraryIndex(connect(libraryId), decode);
    open.set(libraryId, index);
    return index;
  };
  return {
    replaceBook: (libraryId, book) => indexOf(libraryId).replaceBook(book),
    removeBooks: (libraryId, bookIds) => indexOf(libraryId).removeBooks(bookIds),
    findByVector: (libraryId, search) => indexOf(libraryId).findByVector(search),
    findByWords: (libraryId, search) => indexOf(libraryId).findByWords(search),
    countWords: (libraryId, search) => indexOf(libraryId).countWords(search),
    languages: (libraryId) => indexOf(libraryId).languages(),
    close: () => {
      for (const index of open.values()) index.close();
      open.clear();
    },
  };
}
