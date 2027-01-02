// Equal scores order by ascending Book id, then the unit's own id, at every ranking stage
// (calibre-mcp #392): the order never depends on insertion order, first-seen order or a scan order.
import { describe, expect, it } from "vitest";
import { bestPerBook } from "../../../src/domain/ranking/best-per-book.js";
import { rrfFuse } from "../../../src/domain/ranking/rules/fusion.js";
import { byBm25 } from "../../../src/domain/ranking/tie-order.js";
import { l2normalize, topK } from "../../../src/domain/ranking/vector.js";

describe("vector topK", () => {
  it("equal cosines order by book id, then chunk id (inserted out of order)", () => {
    const v = l2normalize(Float32Array.from([1, 0, 0]));
    const cands = [
      { unitId: 30, bookId: 3, vector: v },
      { unitId: 12, bookId: 1, vector: v },
      { unitId: 11, bookId: 1, vector: v },
      { unitId: 20, bookId: 2, vector: v },
    ];
    expect(topK(v, cands, 4).map((h) => [h.bookId, h.unitId])).toEqual([
      [1, 11],
      [1, 12],
      [2, 20],
      [3, 30],
    ]);
  });

  it("book 10 and book 9 at equal cosine → 9 first: ids compare as numbers", () => {
    const v = l2normalize(Float32Array.from([0, 1, 0]));
    const cands = [
      { unitId: 100, bookId: 10, vector: v },
      { unitId: 90, bookId: 9, vector: v },
    ];
    expect(topK(v, cands, 2).map((h) => h.bookId)).toEqual([9, 10]);
  });
});

describe("rrfFuse", () => {
  it("equal fused scores order by ascending id, not first-seen", () => {
    // 3 and 1 swap ranks across the two lists → identical RRF sums
    expect(
      rrfFuse([
        [3, 1],
        [1, 3],
      ]).map((f) => f.id),
    ).toEqual([1, 3]);
  });

  it("ids each seen once at rank 1 tie too", () => {
    expect(rrfFuse([[5], [2]]).map((f) => f.id)).toEqual([2, 5]);
  });
});

const at = (bookId: number, unitId: number, score = -1) => ({ bookId, unitId, score });

// Books indexed 3, 1, 2 with the same text, so their chunk ids rise against the Book order and bm25 is equal.
describe("keyword half tie order", () => {
  const tied = [at(3, 1), at(1, 2), at(2, 3)];

  it("library keyword search: equal bm25 → ascending book id", () => {
    expect(bestPerBook(tied, byBm25, 10).map((h) => h.bookId)).toEqual([1, 2, 3]);
  });

  it("book keyword search: equal bm25 → ascending chunk id", () => {
    const ids = [at(9, 6), at(9, 4), at(9, 5)].toSorted(byBm25).map((h) => h.unitId);
    expect(ids).toEqual([4, 5, 6]);
  });

  it("figure keyword search: keeps the lowest book ids when the limit cuts through a tie", () => {
    expect(
      tied
        .toSorted(byBm25)
        .slice(0, 2)
        .map((h) => h.bookId),
    ).toEqual([1, 2]);
  });

  it("books 10 and 9 at equal bm25 → 9 first", () => {
    expect(bestPerBook([at(10, 1), at(9, 2)], byBm25, 10).map((h) => h.bookId)).toEqual([9, 10]);
  });

  it("a lower bm25 comes before any tie", () => {
    expect([at(1, 1, -1), at(2, 2, -3)].toSorted(byBm25).map((h) => h.bookId)).toEqual([2, 1]);
  });
});
