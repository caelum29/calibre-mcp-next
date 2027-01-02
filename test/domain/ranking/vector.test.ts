import { describe, expect, it } from "vitest";
import { type Candidate, dot, dotAt, l2normalize, topK } from "../../../src/domain/ranking/vector.js";

const EMBED_DIM = 384;

/** A 384-dim vector filled by a generator. */
function vec(fn: (i: number) => number): Float32Array {
  const v = new Float32Array(EMBED_DIM);
  for (let i = 0; i < EMBED_DIM; i++) v[i] = fn(i);
  return v;
}

describe("l2normalize", () => {
  it("scales to unit norm", () => {
    const v = l2normalize(vec((i) => (i < 3 ? i + 1 : 0))); // [1,2,3,0,...]
    let sum = 0;
    for (const x of v) sum += x * x;
    expect(Math.sqrt(sum)).toBeCloseTo(1, 6);
  });

  it("leaves a zero vector untouched (no NaN)", () => {
    const v = l2normalize(new Float32Array(EMBED_DIM));
    expect(v.every((x) => x === 0)).toBe(true);
  });
});

describe("dot / topK", () => {
  it("dot equals cosine for normalized vectors", () => {
    const a = l2normalize(vec((i) => (i === 0 ? 1 : 0)));
    const b = l2normalize(vec((i) => (i === 0 ? 1 : 0)));
    expect(dot(a, b)).toBeCloseTo(1, 6);
  });

  it("ranks candidates by descending similarity and clamps k", () => {
    const query = l2normalize(vec((i) => (i === 0 ? 1 : 0)));
    const cands: Candidate[] = [
      { chunkId: 1, bookId: 10, vector: l2normalize(vec((i) => (i === 1 ? 1 : 0))) }, // orthogonal
      { chunkId: 2, bookId: 20, vector: l2normalize(vec((i) => (i === 0 ? 1 : 0))) }, // identical
      { chunkId: 3, bookId: 30, vector: l2normalize(vec((i) => (i === 0 ? 1 : 0.5))) }, // close
    ];
    const hits = topK(query, cands, 2);
    expect(hits.map((h) => h.chunkId)).toEqual([2, 3]);
    expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score);
  });
});

describe("dotAt", () => {
  it("scores the row at an offset of a flat matrix to the same double as dot", () => {
    const query = Float32Array.from([0.1, 0.2, 0.7]);
    const row = Float32Array.from([0.3, 0.6, 0.9]);
    expect(dotAt(query, Float32Array.from([9, 9, 9, 0.3, 0.6, 0.9]), 3)).toBe(dot(query, row));
  });
});
