// The Index store over node:sqlite (ADR-0062): one Index per Library, its vectors in memory once a search needs them.
import type { DatabaseSync } from "node:sqlite";
import type { BookWriter, CandidateSearch } from "../../app/ports/index-store.js";
import type { decodeVector } from "./vector-blob.js";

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
  _connect: (libraryId: string) => DatabaseSync,
  _parts: IndexStoreParts = {},
): SqliteIndexStore {
  throw new Error("not implemented");
}
