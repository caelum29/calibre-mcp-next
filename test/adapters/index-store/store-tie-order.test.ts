// Equal bm25 orders by Book id and then by the Chunk's own id, compared as numbers, and not by SQLite's scan. Ported from
// the Old server's test/semantic/tie-break-392.test.ts.
import { beforeEach, describe, expect, it } from "vitest";
import { LIB, memoryStore, type OldStore } from "./old-store.js";

describe("FTS (SQLite) tie order (calibre-mcp #392)", () => {
  let s: OldStore;
  beforeEach(() => {
    s = memoryStore();
    // books inserted 3, 1, 2 → row ids rise in that order; identical title + body → identical bm25
    for (const bookId of [3, 1, 2]) {
      s.replaceBook(LIB, { bookId, title: "Same", authors: ["A"] }, [
        { body: "alpha beta", charStart: 0, charEnd: 10 },
      ]);
    }
    // one book, three identical passages
    s.replaceBook(
      LIB,
      { bookId: 9, title: "Other", authors: ["A"] },
      [0, 1, 2].map((i) => ({ body: "omega psi", charStart: i * 20, charEnd: i * 20 + 9 })),
    );
  });

  it("library keyword search: equal bm25 → ascending book id", () => {
    expect(s.searchLibraryFts(LIB, "alpha", 10).map((h) => h.bookId)).toEqual([1, 2, 3]);
  });

  it("library keyword search restricted to a bundle: same order", () => {
    expect(s.searchLibraryFts(LIB, "alpha", 10, new Set([1, 2, 3])).map((h) => h.bookId)).toEqual([1, 2, 3]);
  });

  it("book keyword search: equal bm25 → ascending chunk id", () => {
    const ids = s.searchBookFts(LIB, 9, "omega", 10).map((h) => h.chunkId);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(ids).toHaveLength(3);
  });

  it("library FTS: books 10 and 9 at equal bm25 → 9 first", () => {
    for (const bookId of [10, 9]) {
      s.replaceBook("Num_Lib", { bookId, title: "Same", authors: ["A"] }, [
        { body: "kappa lambda", charStart: 0, charEnd: 12 },
      ]);
    }
    expect(s.searchLibraryFts("Num_Lib", "kappa", 10).map((h) => h.bookId)).toEqual([9, 10]);
  });
});
