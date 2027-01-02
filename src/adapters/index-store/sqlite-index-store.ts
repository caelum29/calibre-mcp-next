// The Index store over node:sqlite (ADR-0062): one Index per Library, its vectors in memory once a search needs them.
import type { BookWriter, CandidateSearch, IndexStates } from "../../app/ports/index-store.js";
import type { Clock } from "../../app/ports/runtime.js";
import type { IndexError } from "../../domain/index-file/index-error.js";
import { ok, type Result } from "../../domain/kernel/result.js";
import type { IndexFiles } from "./index-files.js";
import { type LibraryIndex, libraryIndex } from "./sqlite/library-index.js";
import { decodeVector } from "./vector-blob.js";

export interface IndexStoreParts {
  files: IndexFiles;
  clock: Clock;
  /** Only a test replaces it. */
  decode?: typeof decodeVector;
}

/** The ports over connections that are opened on first use and kept until `close`. */
export interface SqliteIndexStore extends BookWriter, CandidateSearch, IndexStates {
  close(): void;
}

export function createSqliteIndexStore({ files, decode = decodeVector }: IndexStoreParts): SqliteIndexStore {
  const open = new Map<string, LibraryIndex>();
  const onIndex = <T>(libraryId: string, fn: (index: LibraryIndex) => T): Result<T, IndexError> => {
    let index = open.get(libraryId);
    if (!index) {
      const connection = files.open(libraryId, { create: true });
      if (!connection.ok) return connection;
      index = libraryIndex(connection.value, decode);
      open.set(libraryId, index);
    }
    return ok(fn(index));
  };
  return {
    claim: (libraryId) =>
      ok({
        replaceBook: (book) => onIndex(libraryId, (index) => index.replaceBook(book)),
        removeBooks: (bookIds) => onIndex(libraryId, (index) => index.removeBooks(bookIds)),
        report: () => open.size,
        release: () => open.size,
      }),
    stateOf: (libraryId) => onIndex(libraryId, () => ({})),
    findByVector: (libraryId, search) => onIndex(libraryId, (index) => index.findByVector(search)),
    findByWords: (libraryId, search) => onIndex(libraryId, (index) => index.findByWords(search)),
    countWords: (libraryId, search) => onIndex(libraryId, (index) => index.countWords(search)),
    languages: (libraryId) => onIndex(libraryId, (index) => index.languages()),
    close: () => {
      for (const index of open.values()) index.close();
      open.clear();
    },
  };
}
