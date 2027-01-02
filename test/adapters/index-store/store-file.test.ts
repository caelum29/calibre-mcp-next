// One Index file under two connections, as two server processes see it: a Selection, a removed Book and the vectors in
// memory. Ported from the Old server's test/semantic/store-file.integration.test.ts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { axis, type IndexFile, indexFile, LIB, type OldStore, tilt } from "./old-store.js";

const meta = (bookId: number, title = `Book ${bookId}`) => ({ bookId, title, authors: ["Author"] });

function chunks(body: string, vector: Float32Array) {
  const half = Math.floor(body.length / 2);
  return [
    { body: body.slice(0, half), charStart: 0, charEnd: half, vector },
    { body: body.slice(half), charStart: half, charEnd: body.length, vector },
  ];
}

const one = (body: string, vector: Float32Array) => [{ body, charStart: 0, charEnd: body.length, vector }];

let index: IndexFile;
let a: OldStore;
let b: OldStore;
beforeEach(() => {
  index = indexFile();
  a = index.store();
});
afterEach(() => index.remove());

describe("the Index store on a file, two connections (calibre-mcp #322)", () => {
  beforeEach(() => {
    // Books 1–4 share axis 0 with decreasing weight → vector order 1,2,3,4; all share "kernel".
    for (const id of [1, 2, 3, 4]) {
      a.replaceBook(LIB, meta(id), chunks(`kernel scheduling notes for book ${id} only`, tilt(1 - id * 0.1)));
    }
    b = index.store(); // the second "process": its own connection, opened after the writes
  });

  it("allow: a second connection's vector and keyword rankings are the unfiltered ones ∩ allow", () => {
    const allow = new Set([2, 4]);
    const q = axis(0);
    expect(b.searchLibrary(LIB, q, 10).map((h) => h.bookId)).toEqual([1, 2, 3, 4]);
    expect(b.searchLibrary(LIB, q, 10, allow).map((h) => h.bookId)).toEqual([2, 4]);
    const kw = b.searchLibraryFts(LIB, "kernel", 10).map((h) => h.bookId);
    expect(b.searchLibraryFts(LIB, "kernel", 10, allow).map((h) => h.bookId)).toEqual(kw.filter((id) => allow.has(id)));
  });

  it("deleteBooks: the rows are gone for a fresh connection too", () => {
    a.deleteBooks(LIB, [2, 4, 99]);
    const c = index.store();
    expect(
      c
        .searchLibraryFts(LIB, "kernel", 10)
        .map((h) => h.bookId)
        .sort((a, b) => a - b),
    ).toEqual([1, 3]);
  });
});

describe("vectors in memory across two connections (calibre-mcp #337)", () => {
  it("vector search on B sees A's later commits (new book in, deleted book out)", () => {
    a.replaceBook(LIB, meta(1, "x"), one("x", axis(0)));
    b = index.store();
    expect(b.searchLibrary(LIB, axis(0), 10).map((h) => h.bookId)).toEqual([1]); // warms B's cache
    a.replaceBook(LIB, meta(2, "y"), one("y", axis(0)));
    a.deleteBooks(LIB, [1]);
    expect(b.searchLibrary(LIB, axis(0), 10).map((h) => h.bookId)).toEqual([2]);
    expect(b.searchBook(LIB, 1, axis(0), 10)).toEqual([]); // book scope reads the same cache
    expect(b.searchLibraryFts(LIB, "y", 10).map((h) => h.bookId)).toEqual([2]); // keyword was already fresh
  });
});
