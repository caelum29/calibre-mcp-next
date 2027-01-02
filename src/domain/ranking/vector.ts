// The exact vector ranking, ported from the Old server's src/semantic/vector.ts. Vectors are
// L2-normalized when they are written, so cosine similarity is a plain dot product here.

/** L2-normalize in place and return the same array (zero vectors pass through unchanged). */
export function l2normalize(v: Float32Array): Float32Array {
  let sum = 0;
  for (const x of v) sum += x * x;
  const norm = Math.sqrt(sum);
  if (norm > 0) for (let i = 0; i < v.length; i++) v[i] = (v[i] ?? 0) / norm;
  return v;
}

/** Dot product == cosine similarity for pre-normalized vectors. */
export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] ?? 0) * (b[i] ?? 0);
  return s;
}

/**
 * `dot(query, row)` for the row starting at `offset` of a flat matrix, without a subarray per row.
 * Same single accumulator in the same element order as `dot`, so the double it returns is
 * bit-identical: a split accumulator would change the last bits and could flip a tie.
 */
export function dotAt(query: Float32Array, matrix: Float32Array, offset: number): number {
  let s = 0;
  for (let i = 0; i < query.length; i++) s += (query[i] ?? 0) * (matrix[offset + i] ?? 0);
  return s;
}

/** A candidate vector plus the ids needed to resolve it back to a chunk/book. */
export interface Candidate {
  chunkId: number;
  bookId: number;
  vector: Float32Array;
}

/** A scored hit after brute-force cosine ranking. */
export interface ScoredHit {
  chunkId: number;
  bookId: number;
  score: number;
}

/**
 * Brute-force top-k by cosine (dot); k clamps to length. Equal cosines order by book id, then
 * chunk id: a total order, so the ranking never depends on candidate insertion order.
 */
export function topK(query: Float32Array, candidates: Candidate[], k: number): ScoredHit[] {
  const scored = candidates.map((c) => ({
    chunkId: c.chunkId,
    bookId: c.bookId,
    score: dot(query, c.vector),
  }));
  scored.sort((a, b) => b.score - a.score || a.bookId - b.bookId || a.chunkId - b.chunkId);
  return scored.slice(0, Math.max(0, k));
}
