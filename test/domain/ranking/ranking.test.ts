// Hybrid ranking over plain lists: how deep each half is read, what fusion keeps of a hit, and the order of
// equal scores at the fusion and at the rerank (calibre-mcp #259, #392, #457).
import { describe, expect, it } from "vitest";
import { halfDepth } from "../../../src/domain/ranking/ranking.js";
import { hitOf, rank } from "./rank.js";

const hit = (bookId: number, score = 0) => hitOf({ book: bookId }, `b${bookId}`, { score });

describe("halfDepth", () => {
  it.each([
    { mode: "hybrid", limit: 10, reranks: true, depth: 50 },
    { mode: "hybrid", limit: 10, reranks: false, depth: 50 },
    // enough to fill the rerank, and never less than the agent asked for
    { mode: "vector", limit: 10, reranks: true, depth: 30 },
    { mode: "vector", limit: 40, reranks: true, depth: 40 },
    { mode: "vector", limit: 10, reranks: false, depth: 10 },
    { mode: "keyword", limit: 10, reranks: true, depth: 10 },
  ] as const)("$mode, limit $limit, reranks $reranks → $depth", ({ depth, ...request }) => {
    expect(halfDepth({ ...request, scope: "books" })).toBe(depth);
  });
});

describe("hybrid fusion", () => {
  it("keeps the vector cosine on fused hits and reports the max without a reranker", () => {
    const halves = { vector: [hit(1, 0.9), hit(2, 0.85), hit(3, 0.8)], keyword: [hit(3), hit(2), hit(1)] };
    const r = rank(halves, { mode: "hybrid", scope: "books", limit: 3 });
    expect(r.hits.map((h) => h.cosine).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([0.8, 0.85, 0.9]);
    expect(r).toMatchObject({ maxCosine: 0.9, reranked: false, lowConfidence: false });
  });

  it("gives a keyword-only hit no cosine, and its bm25 is never one", () => {
    const r = rank({ keyword: [hit(1, -5)] }, { mode: "hybrid", scope: "books", limit: 3 });
    expect(r.hits).toEqual([{ hit: hit(1, -5) }]);
    expect(r.maxCosine).toBeUndefined();
  });

  it("puts a hit of both halves above the top of one", () => {
    const halves = { vector: [hit(1, 0.9), hit(2, 0.8)], keyword: [hit(3, -9), hit(2, -8)] };
    const r = rank(halves, { mode: "hybrid", scope: "books", limit: 3 });
    expect(r.hits.map((h) => h.hit.bookId)).toEqual([2, 1, 3]);
  });
});

describe("hybrid figure fusion tie-break (#457)", () => {
  // Figure ids run against book order: figure 5 is in book 2, figure 9 in book 1.
  const F5 = hitOf({ book: 2, unit: 5 }, "c", { score: 0.8 });
  const F9 = hitOf({ book: 1, unit: 9 }, "c", { score: 0.8 });
  const run = (vector: (typeof F5)[], keyword: (typeof F5)[], limit = 2) =>
    rank({ vector, keyword }, { mode: "hybrid", scope: "figures", limit }).hits.map((h) => [
      h.hit.bookId,
      h.hit.unitId,
    ]);

  it("orders a fused tie by book id when figure ids run against book order", () => {
    // each figure is rank 1 in one half → equal RRF scores
    expect(run([F5], [F9])).toEqual([
      [1, 9],
      [2, 5],
    ]);
  });

  it("keeps the vector tie order when the halves disagree", () => {
    expect(run([F9, F5], [F5, F9])).toEqual([
      [1, 9],
      [2, 5],
    ]);
  });

  it("keeps the lower book id when a fused tie straddles the cut", () => {
    expect(run([F5], [F9], 1)).toEqual([[1, 9]]);
  });
});

const at = (bookId: number, unit: number, score: number) => hitOf({ book: bookId, unit }, "b", { score });

describe("rerank stage", () => {
  // every passage scores the same → the order must come from the ids, not the fused order
  const flat = { b: 0.5 };

  it("library: equal rerank scores → ascending book id", () => {
    const vector = [at(3, 3, 0.9), at(1, 1, 0.85), at(2, 2, 0.8)];
    const r = rank({ vector }, { mode: "vector", scope: "books", limit: 3 }, flat);
    expect(r.hits.map((h) => h.hit.bookId)).toEqual([1, 2, 3]);
  });

  it("book: equal rerank scores → ascending chunk id", () => {
    const vector = [at(9, 30, 0.9), at(9, 10, 0.85), at(9, 20, 0.8)];
    const r = rank({ vector }, { mode: "vector", scope: "passages", limit: 3 }, flat);
    expect(r.hits.map((h) => h.hit.unitId)).toEqual([10, 20, 30]);
  });

  it("figures: equal rerank scores → ascending book id, then figure id", () => {
    const vector = [at(2, 7, 0.9), at(1, 9, 0.85), at(2, 5, 0.8)];
    const r = rank({ vector }, { mode: "vector", scope: "figures", limit: 3 }, flat);
    expect(r.hits.map((h) => [h.hit.bookId, h.hit.unitId])).toEqual([
      [1, 9],
      [2, 5],
      [2, 7],
    ]);
  });
});
