// What the rerank scores (calibre-mcp #604): a Book both halves found by different Chunks brings its keyword
// Chunk as a second candidate when it is in the keyword half's top 5, at most 30 pairs are scored, and each
// Book keeps its better candidate.
import { describe, expect, it } from "vitest";
import { finishRanking, startRanking } from "../../../src/domain/ranking/ranking.js";
import { hitOf, rank } from "./rank.js";

/** A Chunk by [Book id, Chunk id]. */
const lh = ([book, unit]: [number, number], body: string, score: number) => hitOf({ book, unit }, body, { score });
const passage = (id: number) => lh([1, id], `p${id}`, 0.9 - id / 100);
const lib = (limit: number) => ({ mode: "hybrid", scope: "books", limit }) as const;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** Book 1 is in both halves with different best chunks (vector 11, keyword 12); books 2 and 3 are vector-only. */
const VEC = [lh([1, 11], "v1", 0.8), lh([2, 21], "v2", 0.79), lh([3, 31], "v3", 0.78)];
const KW = [lh([1, 12], "k1", -5)];

describe("library rerank candidates (#604)", () => {
  it("keeps the keyword chunk when it outscores the vector chunk, with the vector half's cosine", () => {
    const r = rank({ vector: VEC, keyword: KW }, lib(3), { k1: 0.9, v1: 0.2, v2: 0.5, v3: 0.4 });
    const top = r.hits[0]!;
    expect([top.hit.bookId, top.hit.body, top.hit.charStart, top.hit.charEnd, top.rerankScore, top.cosine]).toEqual([
      1,
      "k1",
      1200,
      1250,
      0.9,
      0.8,
    ]);
  });

  it("keeps the vector chunk when it outscores the keyword chunk", () => {
    const r = rank({ vector: VEC, keyword: KW }, lib(3), { k1: 0.2, v1: 0.9 });
    expect([r.hits[0]!.hit.body, r.hits[0]!.hit.charStart, r.hits[0]!.rerankScore]).toEqual(["v1", 1100, 0.9]);
  });

  it("keeps the vector chunk on equal scores", () => {
    const r = rank({ vector: VEC, keyword: KW }, lib(3), { k1: 0.6, v1: 0.6 });
    expect([r.hits[0]!.hit.bookId, r.hits[0]!.hit.body]).toEqual([1, "v1"]);
  });

  it("scores both candidates of a two-candidate book in the one rerank call", () => {
    const { calls } = rank({ vector: VEC, keyword: KW }, lib(3), {});
    expect(calls).toEqual([["v1", "k1", "v2", "v3"]]);
  });

  it("gives each book after a two-candidate book its own score", () => {
    const r = rank({ vector: VEC, keyword: KW }, lib(3), { k1: 0.2, v1: 0.3, v2: 0.5, v3: 0.4 });
    expect(r.hits.map((h) => [h.hit.body, h.rerankScore])).toEqual([
      ["v2", 0.5],
      ["v3", 0.4],
      ["v1", 0.3],
    ]);
  });

  it("sends a chunk both halves return only once", () => {
    const { calls } = rank({ vector: VEC, keyword: [lh([1, 11], "v1", -5)] }, lib(3), {});
    expect(calls).toEqual([["v1", "v2", "v3"]]);
  });

  it("gives no second candidate to a book at keyword rank 6", () => {
    const vector = range(1, 6).map((b) => lh([b, b * 10 + 1], `v${b}`, 0.9 - b / 100));
    const keyword = [...range(1, 5).map((b) => lh([b, b * 10 + 1], `v${b}`, -9 + b)), lh([6, 62], "k6", -3)];
    const { calls } = rank({ vector, keyword }, lib(6), {});
    expect(calls).toEqual([["v1", "v2", "v3", "v4", "v5", "v6"]]);
  });

  it("gives a second candidate to a book at keyword rank 5", () => {
    const vector = range(1, 5).map((b) => lh([b, b * 10 + 1], `v${b}`, 0.9 - b / 100));
    const keyword = [...range(1, 4).map((b) => lh([b, b * 10 + 1], `v${b}`, -9 + b)), lh([5, 52], "k5", -3)];
    const { calls } = rank({ vector, keyword }, lib(5), {});
    expect(calls).toEqual([["v1", "v2", "v3", "v4", "v5", "k5"]]);
  });

  // book 4 ties book 1 at fused score 1/61 (each is #1 of one half): the tie goes to the lower id
  it("keeps a keyword-only book's keyword chunk as its single candidate", () => {
    const r = rank({ vector: VEC, keyword: [lh([4, 41], "k4", -5)] }, lib(4), { k4: 0.95 });
    const { calls } = r;
    expect([calls, r.hits[0]!.hit.bookId, r.hits[0]!.hit.body]).toEqual([[["v1", "k4", "v2", "v3"]], 4, "k4"]);
  });

  it("a non-body chunk never joins as a second candidate, and never gets one", () => {
    const body = lh([1, 11], "B1", 0.9);
    const index = { ...lh([1, 12], "IDX1", -9), matter: "back_index" } as const;
    expect(rank({ vector: [body], keyword: [index] }, lib(3), {}).calls).toEqual([["B1"]]);
    expect(rank({ vector: [index], keyword: [body] }, lib(3), {}).calls).toEqual([["IDX1"]]);
  });

  describe("pair cap (RERANK_POOL = 30)", () => {
    // 40 vector-ranked books; the keyword half's top 5 are books 1–5 with different chunks
    const vec40 = range(1, 40).map((b) => lh([b, b * 10 + 1], `v${b}`, 0.9 - b / 1000));
    const kw5 = range(1, 5).map((b) => lh([b, b * 10 + 2], `k${b}`, -10 + b));

    it("scores exactly 30 passages in one call, covering the first 25 fused books", () => {
      const { calls } = rank({ vector: vec40, keyword: kw5 }, lib(40), {});
      const books = new Set(calls[0]!.map((p) => Number(p.slice(1))));
      expect([calls.length, calls[0]!.length, [...books].sort((a, b) => a - b)]).toEqual([1, 30, range(1, 25)]);
    });

    it("emits the books past the cap unscored, in fused order, with their vector chunk", () => {
      const r = rank({ vector: vec40, keyword: kw5 }, lib(40), {});
      const tail = r.hits.slice(25).map((h) => [h.hit.bookId, h.hit.body, h.rerankScore]);
      expect(tail).toEqual(Array.from({ length: 15 }, (_, i) => [26 + i, `v${26 + i}`, undefined]));
    });

    it("ends admission at a two-candidate book that would pass 30 pairs, even when a later book fits", () => {
      // books 1–4 with two candidates and 5–25 with one make 29 pairs; book 26 has two; books 27–40 one.
      // The keyword half ranks books 5–25 in reverse, so that each fuses above book 26 (ranks 50 and 5).
      const same = range(5, 25);
      const filler = range(27, 50);
      const vector = [...same, 1, 2, 3, 4, ...filler, 26].map((b, i) => lh([b, b * 10 + 1], `v${b}`, 0.9 - i / 1000));
      const twice = [1, 2, 3, 4, 26].map((b, i) => lh([b, b * 10 + 2], `k${b}`, -99 + i));
      const keyword = [...twice, ...same.toReversed().map((b, i) => lh([b, b * 10 + 1], `v${b}`, -50 + i))];
      const r = rank({ vector, keyword }, lib(40), {});
      expect([r.calls[0]!.length, r.calls[0]!.includes("v26"), r.calls[0]!.includes("v27")]).toEqual([
        29,
        false,
        false,
      ]);
      expect(r.hits.slice(25).map((h) => h.hit.bookId)).toEqual(range(26, 40));
    });

    it("reranks 30 items for a limit of 10, and 30 figures whatever the halves agree on", () => {
      expect(rank({ vector: vec40 }, lib(10), {}).calls[0]).toEqual(range(1, 30).map((b) => `v${b}`));
      const figures = range(1, 40).map((id) => hitOf({ book: 1, unit: id }, `f${id}`, { score: 0.9 - id / 1000 }));
      const other = [3, 1, 2].map((id, i) => hitOf({ book: 1, unit: id }, `f${id}`, { score: -9 + i }));
      const r = rank({ vector: figures, keyword: other }, { mode: "hybrid", scope: "figures", limit: 5 }, {});
      expect([r.calls[0]!.length, r.hits.length]).toEqual([30, 5]);
    });

    it("counts an index page among the first 30 fused books, though it takes no pair", () => {
      const vector = vec40.map((h) => (h.bookId === 2 ? { ...h, matter: "back_index" as const } : h));
      expect(rank({ vector }, lib(10), {}).calls[0]).toEqual([1, ...range(3, 30)].map((b) => `v${b}`));
    });
  });

  it("orders books with equal kept scores by ascending book id", () => {
    // book 2 leads the fused order (both halves) and keeps its keyword chunk at 0.7; book 1 keeps 0.7 too
    const vector = [lh([2, 21], "v2", 0.85), lh([1, 11], "v1", 0.8)];
    const r = rank({ vector, keyword: [lh([2, 22], "k2", -5)] }, lib(2), { v2: 0.3, k2: 0.7, v1: 0.7 });
    expect(r.hits.map((h) => [h.hit.bookId, h.hit.body])).toEqual([
      [1, "v1"],
      [2, "k2"],
    ]);
  });

  it("without the rerank stage returns the fused order with the vector chunk", () => {
    const r = rank({ vector: VEC, keyword: KW }, lib(3));
    expect(r.hits.map((h) => [h.hit.bookId, h.hit.body, h.rerankScore])).toEqual([
      [1, "v1", undefined],
      [2, "v2", undefined],
      [3, "v3", undefined],
    ]);
    expect([r.reranked, r.calls]).toEqual([false, []]);
  });

  it("when the reranker fails returns the fused order with the vector chunk", () => {
    const r = rank({ vector: VEC, keyword: KW }, lib(3), "fails");
    expect(r.hits.map((h) => [h.hit.bookId, h.hit.body])).toEqual([
      [1, "v1"],
      [2, "v2"],
      [3, "v3"],
    ]);
    expect(r.reranked).toBe(false);
  });

  it("counts a candidate the reranker gave no score as no match", () => {
    const open = startRanking({ vector: VEC, keyword: [] }, { ...lib(3), reranks: true });
    expect(finishRanking(open, [0.2]).hits.map((h) => [h.hit.body, h.rerankScore])).toEqual([
      ["v1", 0.2],
      ["v2", 0],
      ["v3", 0],
    ]);
  });

  it("book scope sends one reranker pair per passage", () => {
    const vector = [passage(1), passage(2), passage(3)];
    expect(rank({ vector }, { mode: "vector", scope: "passages", limit: 3 }, {}).calls).toEqual([["p1", "p2", "p3"]]);
    const keyword = [
      { ...passage(3), score: -5 },
      { ...passage(4), score: -4 },
    ];
    const { calls } = rank({ vector, keyword }, { mode: "hybrid", scope: "passages", limit: 4 }, {});
    expect(calls).toEqual([["p3", "p1", "p2", "p4"]]);
  });
});
