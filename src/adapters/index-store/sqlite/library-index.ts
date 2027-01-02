// The Index of one Library over its connection: what it holds in memory, and each call as one transaction.
import type { DatabaseSync } from "node:sqlite";
import type { FoundChunk, IndexedBook, SearchScope, WordCount } from "../../../app/ports/index-store.js";
import type { WriterClaimState } from "../../../domain/index-file/writer-claim.js";
import { PACKS } from "../../../domain/language/packs.js";
import type { LanguageId } from "../../../domain/language/language-pack.js";
import { bestPerBook } from "../../../domain/ranking/best-per-book.js";
import { keywordMatch, type StemmedQuery, wordMatches } from "../../../domain/ranking/keyword-match.js";
import type { TermStats } from "../../../domain/ranking/keyword-plan.js";
import { keywordChunkDepth } from "../../../domain/ranking/ranking.js";
import { byBm25, byCosine } from "../../../domain/ranking/tie-order.js";
import type { decodeVector } from "../vector-blob.js";
import { removeBooks, replaceBook } from "./book-rows.js";
import { createBookVectors } from "./book-vectors.js";
import { dropClaim, type OwnClaim, readClaim, takeClaim, writeAs } from "./claim-row.js";
import { closeWithoutCheckpoint } from "./close-without-checkpoint.js";
import { foundChunks } from "./found-chunks.js";
import { fts5TermStats, hasTermStats } from "./term-stats.js";
import { read } from "./transaction.js";
import { countBooks, searchWords } from "./word-search.js";

/** The writes to the Books of an Index, inside the transaction that checked the claim. */
export interface BookRows {
  replaceBook(book: IndexedBook): void;
  removeBooks(bookIds: readonly number[]): void;
}

/** The searches and the Writer's claim on the Index of one Library. They throw what SQLite throws. */
export interface LibraryIndex {
  /** Takes the Writer's claim, or answers the one that stands in its way. */
  takeClaim(own: OwnClaim): WriterClaimState | undefined;
  /** The claim on the Index, unless it was abandoned. */
  claimAt(now: number): WriterClaimState | undefined;
  /** Runs `change` and a heartbeat in one transaction; false, and nothing written, when the claim is no longer `own`. */
  writeAs(own: OwnClaim, beat: { now: number; booksDone: number; change?: (rows: BookRows) => void }): boolean;
  dropClaim(own: OwnClaim): void;
  findByVector(search: { scope: SearchScope; vector: Float32Array; depth: number }): FoundChunk[];
  findByWords(search: { scope: SearchScope; query: StemmedQuery; depth: number }): FoundChunk[];
  countWords(search: { scope: SearchScope; query: StemmedQuery }): WordCount[];
  languages(): Set<LanguageId | undefined>;
  bookIds(): number[];
  /** Folds the log into the file, so that the file alone is the whole Index. */
  close(): void;
  /** Closes the connection and leaves the file and its log as they are. */
  abandon(): void;
}

/** The Books of a scope; undefined means all of them. */
function bookIdsOf(scope: SearchScope): readonly number[] | undefined {
  if (scope === "library") return undefined;
  return "bookId" in scope ? [scope.bookId] : scope.bookIds;
}

const isOneBook = (scope: SearchScope): boolean => scope !== "library" && "bookId" in scope;

export function libraryIndex(db: DatabaseSync, decode: typeof decodeVector): LibraryIndex {
  const info = db.prepare("SELECT dimension, revision FROM index_info");
  const dimension = Number(info.get()?.dimension);
  const vectors = createBookVectors(db, { dimension, decode });
  const planned = hasTermStats(db);
  const rows: BookRows = {
    replaceBook: (book) => replaceBook(db, book, dimension),
    removeBooks: (bookIds) => removeBooks(db, bookIds),
  };
  let stats: { revision: number; terms: TermStats } | undefined;
  const revision = (): number => Number(info.get()?.revision);

  /** Undefined when SQLite cannot give them: the keyword half then matches every stem. */
  function termStats(): TermStats | undefined {
    if (!planned) return undefined;
    const now = revision();
    if (stats?.revision !== now) stats = { revision: now, terms: fts5TermStats(db) };
    return stats.terms;
  }

  return {
    takeClaim: (own) => takeClaim(db, own),
    claimAt: (now) => readClaim(db, now),
    writeAs: (own, { change, ...beat }) => writeAs(db, own, { ...beat, change: () => change?.(rows) }),
    dropClaim: (own) => dropClaim(db, own),
    findByVector: ({ scope, vector, depth }) =>
      read(db, () => {
        vectors.refresh(revision());
        const scored = vectors.score(vector, bookIdsOf(scope));
        const best = isOneBook(scope)
          ? [...scored].toSorted(byCosine).slice(0, Math.max(0, depth))
          : bestPerBook(scored, byCosine, depth);
        return foundChunks(db, best);
      }),
    findByWords: ({ scope, query, depth }) =>
      read(db, () => {
        const { match } = keywordMatch(query, termStats());
        if (match === null) return [];
        const bookIds = bookIdsOf(scope);
        const best = isOneBook(scope)
          ? searchWords(db, match, { bookIds, limit: depth })
          : bestPerBook(searchWords(db, match, { bookIds, limit: keywordChunkDepth(depth) }), byBm25, depth);
        return foundChunks(db, best);
      }),
    countWords: ({ scope, query }) =>
      read(db, () =>
        wordMatches(query).map(({ word, match }) => ({ word, books: countBooks(db, match, bookIdsOf(scope)) })),
      ),
    languages: () => {
      const rows = db.prepare("SELECT DISTINCT language FROM books").all();
      return new Set(rows.map(({ language }) => PACKS.find(({ id }) => id === language)?.id));
    },
    bookIds: () =>
      db
        .prepare("SELECT book_id FROM books")
        .all()
        .map((row) => Number(row["book_id"])),
    close: () => {
      try {
        db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch {
        // another process still reads it, and SQLite folds the log in later
      }
      db.close();
    },
    abandon: () => closeWithoutCheckpoint(db),
  };
}
