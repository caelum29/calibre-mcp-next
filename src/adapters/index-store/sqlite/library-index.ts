// The Index of one Library over its connection: what it holds in memory, and each call as one transaction.
import type { DatabaseSync } from "node:sqlite";
import type { FoundChunk, IndexedBook, SearchScope, WordCount } from "../../../app/ports/index-store.js";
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
import { foundChunks } from "./found-chunks.js";
import { fts5TermStats } from "./term-stats.js";
import { read, write } from "./transaction.js";
import { countBooks, searchWords } from "./word-search.js";

/** The ports of the Index store, for one Library. */
export interface LibraryIndex {
  replaceBook(book: IndexedBook): void;
  removeBooks(bookIds: readonly number[]): void;
  findByVector(search: { scope: SearchScope; vector: Float32Array; depth: number }): FoundChunk[];
  findByWords(search: { scope: SearchScope; query: StemmedQuery; depth: number }): FoundChunk[];
  countWords(search: { scope: SearchScope; query: StemmedQuery }): WordCount[];
  languages(): Set<LanguageId | undefined>;
  close(): void;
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
  let stats: { revision: number; terms: TermStats | undefined } | undefined;
  const revision = (): number => Number(info.get()?.revision);

  /** Undefined when they cannot be read: the keyword half then matches every stem. */
  function termStats(): TermStats | undefined {
    const now = revision();
    if (stats?.revision !== now) {
      let terms: TermStats | undefined;
      try {
        terms = fts5TermStats(db);
      } catch {
        // an SQLite without fts5vocab: only the planner needs it
      }
      stats = { revision: now, terms };
    }
    return stats.terms;
  }

  return {
    replaceBook: (book) => write(db, () => replaceBook(db, book, dimension)),
    removeBooks: (bookIds) => write(db, () => removeBooks(db, bookIds)),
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
    close: () => {
      try {
        // the file alone is the whole Index then, to copy or to move
        db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch {
        // another process still reads it, and SQLite folds the log in later
      }
      db.close();
    },
  };
}
