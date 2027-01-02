// How many vectors a search decodes after a write: those of the Books that changed, whoever wrote them. Ported from the
// Old server's test/semantic/store-cache-decodes.test.ts and store-cache-legacy-null-389.test.ts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dot } from "../../../src/domain/ranking/vector.js";
import {
  type IndexFile,
  indexFile,
  LIB,
  type OldChunk,
  type OldStore,
  oldStoreOver,
  openAt,
  tilt as axis,
} from "./old-store.js";

const meta = (bookId: number) => ({ bookId, title: `Book ${bookId}`, authors: ["A"] });

/** Two embedded chunks per book. */
const chunks = (w: number): OldChunk[] => [
  { body: "first half", charStart: 0, charEnd: 10, vector: axis(w) },
  { body: "second half", charStart: 10, charEnd: 21, vector: axis(w - 0.01) },
];

const chunkIds = (s: OldStore) => s.searchLibrary(LIB, axis(1), 10).map((h) => [h.bookId, h.score]);

let index: IndexFile;
let a: OldStore;
beforeEach(() => {
  index = indexFile();
  a = index.store();
  // book id i on weight 1 - i/10
  for (const id of [1, 2, 3, 4]) a.replaceBook(LIB, meta(id), chunks(1 - id / 10));
});
afterEach(() => index.remove());

const decoded = (search: () => object) => index.decoded(search);

describe("decode counts across two connections (calibre-mcp #370)", () => {
  let b: OldStore;
  beforeEach(() => {
    b = index.store();
  });

  it("another connection re-indexing one book re-decodes only that book's vectors", () => {
    expect(decoded(() => b.searchLibrary(LIB, axis(1), 10))).toBe(8);
    a.replaceBook(LIB, meta(2), chunks(0.95)); // book 2 moves to the top
    expect(decoded(() => b.searchLibrary(LIB, axis(1), 10))).toBe(2);
    expect(b.searchLibrary(LIB, axis(1), 10).map((h) => h.bookId)).toEqual([2, 1, 3, 4]);
  });

  it("another connection deleting a book re-decodes nothing and drops it", () => {
    b.searchLibrary(LIB, axis(1), 10);
    a.deleteBooks(LIB, [3]);
    expect(decoded(() => b.searchLibrary(LIB, axis(1), 10))).toBe(0);
    expect(b.searchLibrary(LIB, axis(1), 10).map((h) => h.bookId)).toEqual([1, 2, 4]);
    expect(b.searchBook(LIB, 3, axis(1), 10)).toEqual([]);
  });

  it("a new book from another connection decodes only its own vectors", () => {
    b.searchLibrary(LIB, axis(1), 10);
    a.replaceBook(LIB, meta(5), chunks(0.05));
    expect(decoded(() => b.searchLibrary(LIB, axis(1), 10))).toBe(2);
    expect(b.searchLibrary(LIB, axis(1), 10).map((h) => h.bookId)).toEqual([1, 2, 3, 4, 5]);
  });

  it("the neighbour's close() checkpoint triggers no re-decode", () => {
    b.searchLibrary(LIB, axis(1), 10);
    a.close(); // wal_checkpoint(TRUNCATE) — writes no index rows
    expect(decoded(() => b.searchLibrary(LIB, axis(1), 10))).toBe(0);
  });

  it("after a mix of outside writes the warm cache ranks exactly like a cold one", () => {
    b.searchLibrary(LIB, axis(1), 10);
    a.replaceBook(LIB, meta(2), chunks(0.95));
    a.deleteBooks(LIB, [4]);
    a.replaceBook(LIB, meta(6), chunks(0.55));
    const cold = index.store();
    expect(chunkIds(b)).toEqual(chunkIds(cold));
  });
});

describe("decode counts on own writes (calibre-mcp #370)", () => {
  let s: OldStore;
  beforeEach(() => {
    s = a;
  });

  it("an own re-index re-decodes only the written book and serves its new vectors", () => {
    expect(decoded(() => s.searchLibrary(LIB, axis(1), 10))).toBe(8);
    s.replaceBook(LIB, meta(3), chunks(0.99));
    expect(decoded(() => s.searchLibrary(LIB, axis(1), 10))).toBe(2);
    expect(s.searchLibrary(LIB, axis(1), 10).map((h) => h.bookId)).toEqual([3, 1, 2, 4]);
  });

  it("an own re-index of the same book twice in a row still serves the last vectors", () => {
    s.searchLibrary(LIB, axis(1), 10);
    s.replaceBook(LIB, meta(4), chunks(0.98));
    s.replaceBook(LIB, meta(4), chunks(0.97)); // same millisecond is likely here
    expect(decoded(() => s.searchLibrary(LIB, axis(1), 10))).toBe(2);
    expect(s.searchLibrary(LIB, axis(1), 1)[0]!.score).toBeCloseTo(dot(axis(0.97), axis(1)), 6);
  });

  it("book-scope results are identical on cold and warm cache", () => {
    const cold = s.searchBook(LIB, 1, axis(1), 5); // first call reads the vectors
    const warm = s.searchBook(LIB, 1, axis(1), 5); // second call is pure memory
    expect(warm).toEqual(cold);
    expect(decoded(() => s.searchBook(LIB, 999, axis(1), 5))).toBe(0); // a Book without vectors reads none
    expect(s.searchBook(LIB, 999, axis(1), 5)).toEqual([]);
  });

  it("a write in another Library keeps the vectors of this one", () => {
    const other = indexFile();
    const files: Record<string, IndexFile> = { LibA: index, LibB: other };
    const connections = oldStoreOver((lib) => openAt(files[lib]?.file ?? ""), { decode: index.decode });
    connections.searchLibrary("LibA", axis(1), 5);
    connections.replaceBook("LibB", meta(1), chunks(0.5));
    expect(decoded(() => connections.searchLibrary("LibA", axis(1), 5))).toBe(0);
    expect(decoded(() => connections.searchLibrary("LibB", axis(1), 5))).toBe(2);
    connections.close();
    other.remove();
  });

  it("an own delete re-decodes nothing and drops the book", () => {
    s.searchLibrary(LIB, axis(1), 10);
    s.deleteBooks(LIB, [1]);
    expect(decoded(() => s.searchLibrary(LIB, axis(1), 10))).toBe(0);
    expect(s.searchLibrary(LIB, axis(1), 10).map((h) => h.bookId)).toEqual([2, 3, 4]);
  });
});
