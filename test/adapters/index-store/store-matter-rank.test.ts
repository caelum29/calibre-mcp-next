// In each half a Book is represented by its best Chunk of body text; only a Book that has none among the candidates is
// represented by another. Ported from the Old server's test/semantic/store-matter-rank-605.test.ts.
import { describe, expect, it } from "vitest";
import type { MatterKind } from "../../../src/domain/outline/matter-kind.js";
import { LIB, memoryStore, type OldChunk, type OldStore, tilt } from "./old-store.js";

const ch = (...[i, body, w, matterKind]: [number, string, number, MatterKind]): OldChunk => ({
  body,
  charStart: i * 100,
  charEnd: i * 100 + 90,
  vector: tilt(w),
  matterKind,
});

const book = (s: OldStore, bookId: number, chunks: OldChunk[]) =>
  s.replaceBook(LIB, { bookId, title: `Book ${bookId}`, authors: [] }, chunks);

function seeded(): OldStore {
  const s = memoryStore();
  // Book 1: its index page is the closest chunk; its body chunk trails.
  book(s, 1, [ch(0, "kiwi kiwi kiwi index, 12", 0.99, "back_index"), ch(1, "kiwi grows on vines", 0.6, "body")]);
  // Book 2: body only.
  book(s, 2, [ch(0, "kiwi orchards in spring", 0.7, "body")]);
  // Book 3: only non-body chunks (a contents page and a copyright page).
  book(s, 3, [ch(0, "kiwi contents 3", 0.8, "front"), ch(1, "kiwi kiwi all rights reserved", 0.9, "back_other")]);
  return s;
}

const view = (hits: { bookId: number; charStart: number; matterKind?: MatterKind }[]) =>
  hits.map((h) => [h.bookId, h.charStart, h.matterKind]);

describe("library-scope representative chunk (calibre-mcp #605)", () => {
  it("vector half: best body chunk per book, else the best non-body chunk; books ranked by it", () => {
    const s = seeded();
    expect(view(s.searchLibrary(LIB, tilt(1), 10))).toEqual([
      [3, 100, "back_other"],
      [2, 0, "body"],
      [1, 100, "body"],
    ]);
  });

  it("vector half: the score is the representative chunk's own cosine", () => {
    const s = seeded();
    const top1 = s.searchLibrary(LIB, tilt(1), 10).find((h) => h.bookId === 1)!;
    expect(top1.score).toBe(s.searchBook(LIB, 1, tilt(1), 2).find((h) => h.charStart === 100)!.score);
  });

  it("keyword half: best body chunk per book among the pool, else the best non-body chunk", () => {
    const s = seeded();
    const hits = s.searchLibraryFts(LIB, "kiwi", 10);
    expect(hits.map((h) => [h.bookId, h.matterKind]).sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual([
      [1, "body"],
      [2, "body"],
      [3, "back_other"],
    ]);
  });

  it("keyword half: books are ordered by their representative's bm25", () => {
    const s = seeded();
    const hits = s.searchLibraryFts(LIB, "kiwi", 10);
    const scores = hits.map((h) => h.score);
    expect(scores).toEqual([...scores].sort((a, b) => a - b));
  });

  it("a Book written again with other kinds changes the vector representative", () => {
    const s = memoryStore();
    book(s, 1, [ch(0, "index page", 0.99, "body"), ch(1, "real prose", 0.6, "body")]);
    expect(view(s.searchLibrary(LIB, tilt(1), 1))).toEqual([[1, 0, "body"]]);
    book(s, 1, [ch(0, "index page", 0.99, "back_index"), ch(1, "real prose", 0.6, "body")]);
    expect(view(s.searchLibrary(LIB, tilt(1), 1))).toEqual([[1, 100, "body"]]);
  });
});
