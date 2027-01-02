// The Index store over node:sqlite (ADR-0062): one Index per Library, its vectors in memory once a search needs them.
import { statSync } from "node:fs";
import type {
  BookWriter,
  CandidateSearch,
  IndexedBooks,
  IndexStates,
  WriterClaim,
} from "../../app/ports/index-store.js";
import type { Clock } from "../../app/ports/runtime.js";
import type { IndexError } from "../../domain/index-file/index-error.js";
import { ok, type Result } from "../../domain/kernel/result.js";
import type { IndexFiles } from "./index-files.js";
import { onFile } from "./sqlite-failure.js";
import { closeWithoutCheckpoint } from "./sqlite/close-without-checkpoint.js";
import { type LibraryIndex, libraryIndex } from "./sqlite/library-index.js";
import { decodeVector } from "./vector-blob.js";
import { claimIndex } from "./writer-claim.js";

export interface IndexStoreParts {
  files: IndexFiles;
  clock: Clock;
  /** Only a test replaces it. */
  decode?: typeof decodeVector;
}

/** The ports over connections that are opened on first use and kept until `close`, which also releases every claim. */
export interface SqliteIndexStore extends BookWriter, CandidateSearch, IndexedBooks, IndexStates {
  close(): void;
}

/** Tells a file from the one that is made under its name after it was deleted; undefined when there is none. */
function fileMark(path: string): string | undefined {
  const stats = statSync(path, { throwIfNoEntry: false });
  return stats && `${stats.dev}:${stats.ino}:${stats.birthtimeMs}`;
}

/** The store over `files`. */
export function createSqliteIndexStore({ files, clock, decode = decodeVector }: IndexStoreParts): SqliteIndexStore {
  const open = new Map<string, { index: LibraryIndex; mark: string | undefined }>();
  const claims = new Set<WriterClaim>();

  function letGo(libraryId: string, how: "close" | "abandon" = "close"): void {
    open.get(libraryId)?.index[how]();
    open.delete(libraryId);
  }

  function indexOf(libraryId: string, create: boolean): Result<LibraryIndex, IndexError> {
    const path = files.pathOf(libraryId);
    const known = open.get(libraryId);
    if (known && known.mark === fileMark(path)) return ok(known.index);
    // the user deleted the file, as a next step asks: the connection would go on answering from the old one
    letGo(libraryId);
    const connection = files.open(libraryId, { create });
    if (!connection.ok) return connection;
    try {
      const index = libraryIndex(connection.value, decode);
      open.set(libraryId, { index, mark: fileMark(path) });
      return ok(index);
    } catch (error) {
      closeWithoutCheckpoint(connection.value);
      throw error;
    }
  }

  function onIndex<T>(
    libraryId: string,
    fn: (index: LibraryIndex) => T,
    { create = false } = {},
  ): Result<T, IndexError> {
    const result = onFile(files.pathOf(libraryId), () => {
      const index = indexOf(libraryId, create);
      return index.ok ? ok(fn(index.value)) : index;
    });
    // nothing is remembered of a damaged file, so that a new one is found without a restart
    if (!result.ok && result.error.code === "index_damaged") letGo(libraryId, "abandon");
    return result;
  }

  return {
    claim: (libraryId, request) => {
      // only the first call makes an Index: a run whose file was deleted ends instead of starting an empty one
      const ready = onIndex(libraryId, () => undefined, { create: true });
      if (!ready.ok) return ready;
      const target = {
        file: files.pathOf(libraryId),
        clock,
        run: <T>(fn: (index: LibraryIndex) => T) => onIndex(libraryId, fn),
      };
      const claim = claimIndex(target, request, () => claim.ok && claims.delete(claim.value));
      if (claim.ok) claims.add(claim.value);
      return claim;
    },
    bookIds: (libraryId) => {
      throw new Error(`not implemented: ${files.pathOf(libraryId)}`);
    },
    stateOf: (libraryId) => files.look(libraryId, clock.now()),
    findByVector: (libraryId, search) => onIndex(libraryId, (index) => index.findByVector(search)),
    findByWords: (libraryId, search) => onIndex(libraryId, (index) => index.findByWords(search)),
    countWords: (libraryId, search) => onIndex(libraryId, (index) => index.countWords(search)),
    languages: (libraryId) => onIndex(libraryId, (index) => index.languages()),
    close: () => {
      for (const claim of claims) claim.release();
      for (const libraryId of open.keys()) letGo(libraryId);
    },
  };
}
