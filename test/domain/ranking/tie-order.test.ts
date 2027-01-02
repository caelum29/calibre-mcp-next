// Equal scores order by ascending Book id, then the unit's own id, at every ranking stage
// (calibre-mcp #392): the order never depends on insertion order, first-seen order or a scan order.
import { describe, expect, it } from "vitest";
import { rrfFuse } from "../../../src/domain/ranking/fusion.js";
import { l2normalize, topK } from "../../../src/domain/ranking/vector.js";

describe("vector topK", () => {
  it("equal cosines order by book id, then chunk id (inserted out of order)", () => {
    const v = l2normalize(Float32Array.from([1, 0, 0]));
    const cands = [
      { chunkId: 30, bookId: 3, vector: v },
      { chunkId: 12, bookId: 1, vector: v },
      { chunkId: 11, bookId: 1, vector: v },
      { chunkId: 20, bookId: 2, vector: v },
    ];
    expect(topK(v, cands, 4).map((h) => [h.bookId, h.chunkId])).toEqual([
      [1, 11],
      [1, 12],
      [2, 20],
      [3, 30],
    ]);
  });

  it("book 10 and book 9 at equal cosine → 9 first: ids compare as numbers", () => {
    const v = l2normalize(Float32Array.from([0, 1, 0]));
    const cands = [
      { chunkId: 100, bookId: 10, vector: v },
      { chunkId: 90, bookId: 9, vector: v },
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
