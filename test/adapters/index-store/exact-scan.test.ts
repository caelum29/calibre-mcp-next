// The vector half over Chunks whose ids are mixed between Books, as they are once Books were replaced: the same ranking
// as a plain sort, and the order of equal scores. Ported from the Old server's test/semantic/chunk-matrix-618.test.ts,
// whose packed matrix is an Index here.
import { onTestFinished, describe, expect, it } from "vitest";
import { openIndex } from "../../../src/adapters/index-store/open-index.js";
import { createSqliteIndexStore } from "../../../src/adapters/index-store/sqlite-index-store.js";
import { createSystemClock } from "../../../src/adapters/runtime/system-clock.js";
import { encodeVector } from "../../../src/adapters/index-store/vector-blob.js";
import type { SearchScope } from "../../../src/app/ports/index-store.js";
import type { Candidate } from "../../../src/domain/ranking/vector.js";
import { hashEmbedder } from "../../fakes/hash-embedder.js";
import { connectionFiles, indexedBook, valueOf, withWrites } from "../../fakes/indexed-books.js";
import { axis, EMBED_DIM, LIB } from "./old-store.js";
import { oracleBook, oracleLibrary, type SeededBook, seededLibrary, seededQueries } from "./vector-oracle.js";

type Scan = (scope: SearchScope, vector: Float32Array, depth: number) => ReturnType<typeof oracleLibrary>;

/** An Index that holds the candidates under their own Chunk ids, which the store itself never lets a caller choose. */
function matrixOf(cands: (Omit<Candidate, "unitId"> & { chunkId: number })[]): Scan {
  const db = openIndex(":memory:", { libraryId: LIB, embedder: hashEmbedder.description });
  const files = connectionFiles(() => db);
  const store = withWrites(createSqliteIndexStore({ files, clock: createSystemClock() }));
  onTestFinished(store.close);
  for (const bookId of new Set(cands.map((c) => c.bookId))) {
    store.replaceBook(LIB, indexedBook({ bookId, chunks: [] }));
  }
  const chunk = db.prepare("INSERT INTO chunks VALUES (?, ?, 0, 1, 0, 1, 'body')");
  const text = db.prepare("INSERT INTO chunk_texts VALUES (?, 'x', 'x', 'x')");
  const vector = db.prepare("INSERT INTO chunk_vectors VALUES (?, ?)");
  for (const c of cands) {
    chunk.run(c.chunkId, c.bookId);
    text.run(c.chunkId);
    vector.run(c.chunkId, encodeVector(c.vector, EMBED_DIM));
  }
  return (scope, query, depth) =>
    valueOf(store.findByVector(LIB, { scope, vector: query, depth })).map(({ bookId, unitId, score }) => ({
      bookId,
      chunkId: unitId,
      score,
    }));
}

// One list of arguments each, as more than three parameters are an error here and the ported calls have four.
const libraryTop = (...[m, q, k, allow]: [Scan, Float32Array, number, ReadonlySet<number>?]) =>
  m(allow ? { bookIds: [...allow] } : "library", q, k);
const bookTop = (...[m, bookId, q, k]: [Scan, number, Float32Array, number]) => m({ bookId }, q, k);

/** Candidates of a seeded library with chunk ids interleaved across books (as rowids are). */
function candidatesOf(books: SeededBook[]): { chunkId: number; bookId: number; vector: Float32Array }[] {
  const longest = Math.max(...books.map((b) => b.vectors.length));
  return Array.from({ length: longest }, (_, c) =>
    books.flatMap(({ bookId, vectors }) => (vectors[c] ? [{ bookId, vector: vectors[c] }] : [])),
  )
    .flat()
    .map((row, i) => ({ ...row, chunkId: 100 + i }));
}

const hits = (xs: { bookId: number; chunkId: number; score: number }[]) =>
  xs.map((h) => [h.bookId, h.chunkId, h.score]);

describe("libraryTop / bookTop equal a plain sort on a seeded library (calibre-mcp #618)", () => {
  describe.each([1, 2, 3])("seed %i", (seed) => {
    const books = seededLibrary(seed);
    const rows = candidatesOf(books);
    const cands = rows.map(({ chunkId, ...row }) => ({ ...row, unitId: chunkId }));
    const queries = seededQueries(seed, books);
    const allow = new Set(books.filter((_, i) => i % 3 !== 1).map((b) => b.bookId));

    it("library scope, k ∈ {1, 3, 10, 55, 500}, with and without allow", () => {
      const m = matrixOf(rows);
      for (const q of queries) {
        for (const k of [1, 3, 10, 55, 500]) {
          expect(hits(libraryTop(m, q, k))).toStrictEqual(hits(oracleLibrary(q, cands, k)));
          expect(hits(libraryTop(m, q, k, allow))).toStrictEqual(hits(oracleLibrary(q, cands, k, allow)));
        }
      }
    });

    it("book scope, every book, k ∈ {1, 5, 100}", () => {
      const m = matrixOf(rows);
      for (const q of [...queries.slice(0, 2), ...queries.slice(3)]) {
        for (const [b, k] of books.flatMap((book) => [1, 5, 100].map((depth) => [book, depth] as const))) {
          expect(hits(bookTop(m, b.bookId, q, k))).toStrictEqual(hits(oracleBook(q, cands, b.bookId, k)));
        }
      }
    });
  });

  it("the seeded library really has tied best scores across books", () => {
    const books = seededLibrary(1);
    const cands = candidatesOf(books).map(({ chunkId, ...row }) => ({ ...row, unitId: chunkId }));
    const q = seededQueries(1, books)[3]!;
    const scores = oracleLibrary(q, cands, 500).map((h) => h.score);
    expect(new Set(scores).size).toBeLessThan(scores.length);
  });
});

describe("tie order (calibre-mcp #618)", () => {
  const v = axis(0);

  it("two books with equal best scores: the lower book id comes first", () => {
    const m = matrixOf([
      { chunkId: 1, bookId: 7, vector: v },
      { chunkId: 2, bookId: 3, vector: v },
    ]);
    expect(libraryTop(m, v, 2).map((h) => h.bookId)).toEqual([3, 7]);
  });

  it("one book with two chunks of equal best score: the lower chunk id is the book's chunk", () => {
    const m = matrixOf([
      { chunkId: 4, bookId: 1, vector: axis(5) },
      { chunkId: 6, bookId: 1, vector: v },
      { chunkId: 9, bookId: 1, vector: v },
    ]);
    expect(libraryTop(m, v, 1).map((h) => h.chunkId)).toEqual([6]);
  });

  it("book scope with equal scores: ascending chunk id", () => {
    const m = matrixOf([
      { chunkId: 12, bookId: 1, vector: v },
      { chunkId: 5, bookId: 1, vector: v },
      { chunkId: 8, bookId: 1, vector: v },
    ]);
    expect(bookTop(m, 1, v, 3).map((h) => h.chunkId)).toEqual([5, 8, 12]);
  });

  it("an allowed and a disallowed book tie: only the allowed one is returned", () => {
    const m = matrixOf([
      { chunkId: 1, bookId: 2, vector: v },
      { chunkId: 2, bookId: 5, vector: v },
    ]);
    expect(libraryTop(m, v, 5, new Set([5])).map((h) => [h.bookId, h.chunkId])).toEqual([[5, 2]]);
  });

  it("an empty allow set returns nothing; a book unknown to bookTop returns nothing", () => {
    const m = matrixOf([{ chunkId: 1, bookId: 2, vector: v }]);
    expect(libraryTop(m, v, 5, new Set())).toEqual([]);
    expect(bookTop(m, 99, v, 5)).toEqual([]);
  });
});
