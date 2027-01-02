// The vector half gives exactly the Chunks and scores of a plain sort over the same rows, cold and after every kind of
// refresh. Ported from the Old server's test/semantic/store-vector-oracle-618.test.ts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decodeVector } from "../../../src/adapters/index-store/vector-blob.js";
import type { Candidate } from "../../../src/domain/ranking/vector.js";
import { EMBED_DIM, type IndexFile, indexFile, LIB, type OldStore } from "./old-store.js";
import {
  mulberry32,
  oracleBook,
  oracleLibrary,
  randomUnit,
  type SeededBook,
  seededLibrary,
  seededQueries,
} from "./vector-oracle.js";

const write = (s: OldStore, b: SeededBook) => {
  const chunks = b.vectors.map((vector, i) => ({
    body: `chunk ${i}`,
    charStart: i * 10,
    charEnd: i * 10 + 9,
    vector,
  }));
  s.replaceBook(LIB, { bookId: b.bookId, title: `Book ${b.bookId}`, authors: ["A"] }, chunks);
};

let index: IndexFile;
let a: OldStore; // writer
let b: OldStore; // reader under test
beforeEach(() => {
  index = indexFile();
  a = index.store();
  b = index.store();
});
afterEach(() => index.remove());

/** Every vector of the index file, decoded — the oracle's candidate set. */
function oracleCandidates(): Candidate[] {
  const rows = index
    .raw({ readOnly: true })
    .prepare("SELECT chunk_id, book_id, vector FROM chunks JOIN chunk_vectors USING (chunk_id)")
    .all();
  return rows.map((r) => ({
    unitId: Number(r.chunk_id),
    bookId: Number(r.book_id),
    vector: ArrayBuffer.isView(r.vector) ? decodeVector(r.vector, EMBED_DIM) : new Float32Array(),
  }));
}

const decoded = (search: () => object) => index.decoded(search);

describe("store vector search equals a plain sort (calibre-mcp #618)", () => {
  const books = seededLibrary(42);
  const queries = seededQueries(42, books);
  const ids = books.map((x) => x.bookId);

  /** The store and the oracle agree on both scopes for every query and several k. */
  function expectOracle(s: OldStore): void {
    const cands = oracleCandidates();
    const present = [...new Set(cands.map((c) => c.bookId))];
    const allow = new Set(present.filter((_, i) => i % 4 !== 2));
    const lib = (k: number, q: Float32Array, al?: ReadonlySet<number>) =>
      s.searchLibrary(LIB, q, k, al).map((h) => [h.bookId, h.chunkId, h.score]);
    const want = (k: number, q: Float32Array, al?: ReadonlySet<number>) =>
      oracleLibrary(q, cands, k, al).map((h) => [h.bookId, h.chunkId, h.score]);
    for (const q of queries) {
      for (const k of [1, 7, 50, 200]) {
        expect(lib(k, q)).toStrictEqual(want(k, q));
        expect(lib(k, q, allow)).toStrictEqual(want(k, q, allow));
      }
      for (const id of present.slice(0, 12)) {
        expect(s.searchBook(LIB, id, q, 6).map((h) => [h.chunkId, h.score])).toStrictEqual(
          oracleBook(q, cands, id, 6).map((h) => [h.chunkId, h.score]),
        );
      }
    }
  }

  /** b's results for both scopes equal a cold store's, offsets included. */
  function expectCold(): void {
    const cold = index.store();
    for (const q of queries) {
      const strip = (s: OldStore) =>
        s.searchLibrary(LIB, q, 200).map((h) => [h.bookId, h.chunkId, h.charStart, h.score]);
      expect(strip(b)).toStrictEqual(strip(cold));
      for (const id of [ids[0]!, ids[5]!, ids[17]!, 1]) {
        const book = (s: OldStore) => s.searchBook(LIB, id, q, 10).map((h) => [h.chunkId, h.charStart, h.score]);
        expect(book(b)).toStrictEqual(book(cold));
      }
    }
  }

  beforeEach(() => {
    for (const book of books) write(a, book);
    b.searchLibrary(LIB, queries[0]!, 5); // its vectors are in memory before the writes
  });

  it("cold: both scopes, with and without allow, equal the oracle exactly", () => {
    expectOracle(b);
  });

  it("after another connection rewrites a book: equals the oracle and a cold store", () => {
    const rand = mulberry32(3);
    write(a, { bookId: ids[5]!, vectors: [randomUnit(rand), queries[3]!.slice(), randomUnit(rand)] });
    expectOracle(b);
    expectCold();
  });

  it("after an own rewrite: equals the oracle and a cold store", () => {
    write(b, { bookId: ids[17]!, vectors: [queries[4]!.slice(), queries[4]!.slice()] });
    expectOracle(b);
    expectCold();
  });

  it("after a delete and a new book: equals the oracle and a cold store", () => {
    a.deleteBooks(LIB, [ids[0]!]);
    write(a, { bookId: 1, vectors: [queries[3]!.slice()] }); // new, below every seeded id, ties a stored vector
    expectOracle(b);
    expectCold();
  });
});

describe("refresh reached through book scope decodes only the touched books (calibre-mcp #618)", () => {
  const books = seededLibrary(9, 8, 4);
  const rand = mulberry32(17);
  const total = books.reduce((n, x) => n + x.vectors.length, 0);

  beforeEach(() => {
    for (const book of books) write(a, book);
  });

  it("a cold book-scope search decodes the whole library once, then nothing", () => {
    const q = randomUnit(rand);
    expect(decoded(() => b.searchBook(LIB, books[2]!.bookId, q, 5))).toBe(total);
    expect(decoded(() => b.searchBook(LIB, books[3]!.bookId, q, 5))).toBe(0);
    expect(decoded(() => b.searchLibrary(LIB, q, 5))).toBe(0);
  });

  it("another connection's rewrite: the next book-scope search decodes only that book", () => {
    const q = randomUnit(rand);
    b.searchLibrary(LIB, q, 5);
    write(a, { bookId: books[1]!.bookId, vectors: [q.slice(), randomUnit(rand), randomUnit(rand)] });
    expect(decoded(() => b.searchBook(LIB, books[4]!.bookId, q, 5))).toBe(3);
    expect(b.searchBook(LIB, books[1]!.bookId, q, 1).map((h) => h.charStart)).toEqual([0]);
  });

  it("an own rewrite: the next book-scope search decodes only that book", () => {
    const q = randomUnit(rand);
    b.searchBook(LIB, books[0]!.bookId, q, 5);
    write(b, { bookId: books[6]!.bookId, vectors: [randomUnit(rand), q.slice()] });
    expect(decoded(() => b.searchBook(LIB, books[6]!.bookId, q, 5))).toBe(2);
    expect(b.searchBook(LIB, books[6]!.bookId, q, 1).map((h) => h.charStart)).toEqual([10]);
  });

  it("a delete then a new book: book scope decodes only the new book's vectors", () => {
    const q = randomUnit(rand);
    b.searchBook(LIB, books[0]!.bookId, q, 5);
    a.deleteBooks(LIB, [books[3]!.bookId]);
    write(a, { bookId: 999, vectors: [q.slice()] });
    expect(decoded(() => b.searchBook(LIB, 999, q, 5))).toBe(1);
    expect(b.searchBook(LIB, books[3]!.bookId, q, 5)).toEqual([]);
  });
});
