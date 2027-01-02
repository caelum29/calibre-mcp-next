// A MATCH that runs once and is then joined gives the rows and the scores of the plain join, which SQLite may run Chunk
// by Chunk. Ported from the Old server's test/semantic/store-fts-plan.test.ts.
import type { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fts5TermStats } from "../../../src/adapters/index-store/sqlite/term-stats.js";
import { keywordMatch } from "../../../src/domain/ranking/keyword-match.js";
import { stemQuery } from "../../../src/domain/ranking/stem-query.js";
import { stemmer } from "../../fakes/indexed-books.js";
import { axis, EMBED_DIM, type IndexFile, indexFile, LIB, type OldChunk, type OldStore } from "./old-store.js";

// The plain join, with the store's weights. Both sides get their MATCH from the same plan over the file's
// term statistics, so they compare like with like.
const LEGACY_BOOK_FTS = `SELECT c.chunk_id, bm25(chunk_fts, 1.0, 1.0, 0.5) AS score
  FROM chunk_fts JOIN chunks c ON c.chunk_id = chunk_fts.rowid
  WHERE chunk_fts MATCH ? AND c.book_id = ? ORDER BY score LIMIT ?`;

const LEGACY_ALLOW_FTS = `SELECT c.chunk_id, c.book_id, bm25(chunk_fts, 1.0, 1.0, 0.5) AS score
  FROM chunk_fts JOIN chunks c ON c.chunk_id = chunk_fts.rowid
  WHERE chunk_fts MATCH ? AND c.book_id IN (SELECT value FROM json_each(?))
  ORDER BY score LIMIT ?`;

const VOCAB_EN = ["transaction", "lock", "isolation", "index", "query", "planner", "commit", "rollback"];
const VOCAB_RU = ["транзакция", "блокировка", "изоляция", "индекс", "запрос", "и", "в", "как"];

/** Deterministic varied bodies: term mix + filler length differ per chunk → distinct bm25. */
function body(book: number, n: number): string {
  const vocab = book % 2 === 0 ? VOCAB_RU : VOCAB_EN;
  const words = Array.from({ length: 1 + ((book * 7 + n * 3) % 11) }, (_, i) => vocab[(book + n * i) % vocab.length]!);
  const filler = Array.from({ length: 3 + ((n * 5 + book) % 9) }, (_, i) => `filler${i}`);
  return [...words, ...filler].join(" ");
}

/** Group-insensitive view: ties (equal score) may come back in any order on either plan. */
function canon(rows: { id: number; score: number }[]): string[] {
  return rows.toSorted((a, b) => a.score - b.score || a.id - b.id).map((r) => `${r.id}:${r.score}`);
}

describe("the join after the MATCH ≡ the plain join", () => {
  let index: IndexFile;
  let s: OldStore;
  let raw: DatabaseSync;
  let match: (q: string) => string | null;

  beforeAll(() => {
    index = indexFile();
    s = index.store();
    for (let book = 1; book <= 6; book++) {
      const chunks: OldChunk[] = [];
      let at = 0;
      for (let n = 0; n < 25; n++) {
        const b = body(book, n);
        chunks.push({ body: b, charStart: at, charEnd: at + b.length, vector: axis((book * 31 + n) % EMBED_DIM) });
        at += b.length + 1;
      }
      s.replaceBook(LIB, { bookId: book, title: `Book ${book} transaction`, authors: ["A"] }, chunks);
    }
    raw = index.raw({ readOnly: true });
    const stats = fts5TermStats(raw);
    match = (q) => keywordMatch(stemQuery(q, stemmer, new Set([undefined])), stats).match;
  });
  afterAll(() => index.remove());

  const queries = [
    "transaction isolation lock",
    "query planner",
    "commit",
    "транзакция и блокировка в индекс",
    "как запрос",
    "transaction",
    "nomatchtoken",
  ];

  describe.each(queries)("%s", (q) => {
    it.each([3, 10, 50])("one Book, k=%i", (k) => {
      for (let book = 1; book <= 6; book++) {
        const legacy = raw
          .prepare(LEGACY_BOOK_FTS)
          .all(match(q), book, k)
          .map((r) => ({ id: Number(r.chunk_id), score: Number(r.score) }));
        const got = s.searchBookFts(LIB, book, q, k).map((h) => ({ id: h.chunkId, score: h.score }));
        expect(got.map((r) => r.score)).toEqual(legacy.map((r) => r.score)); // rank order of scores
        expect(canon(got)).toEqual(canon(legacy)); // same chunks per score
      }
    });

    it.each([[[1]], [[2, 5]], [[1, 3, 4, 6]]])("the Books %j: identical book ranking", (allow) => {
      const k = 10;
      const pool = Math.max(k * 20, 200); // the depth searchLibraryFts reads
      const rows = raw.prepare(LEGACY_ALLOW_FTS).all(match(q), JSON.stringify(allow), pool);
      // the first row of each Book, as searchLibraryFts reduces the pool
      const books = [...new Set(rows.map((r) => Number(r.book_id)))];
      const legacy = books.map((bookId) => ({
        bookId,
        score: Number(rows.find((r) => Number(r.book_id) === bookId)?.score),
      }));
      const got = s.searchLibraryFts(LIB, q, k, new Set(allow)).map((h) => ({ bookId: h.bookId, score: h.score }));
      expect(got).toEqual(legacy.slice(0, k));
    });
  });

  it("fixture actually exercises ranking (multi-hit books, distinct scores)", () => {
    const hits = s.searchBookFts(LIB, 1, "transaction isolation lock", 50);
    expect(hits.length).toBeGreaterThan(5);
    expect(new Set(hits.map((h) => h.score)).size).toBeGreaterThan(3);
  });
});
