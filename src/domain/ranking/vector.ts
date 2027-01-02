// The exact vector ranking, ported from the Old server's src/semantic/vector.ts. A dot product is the cosine
// only of vectors that went through l2normalize: both the stored ones and the question's must.
import { byCosine, type Placed, type Scored } from "./tie-order.js";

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

/** A Chunk's or a Figure's vector, with the ids it is found by. */
export interface Candidate extends Placed {
  vector: Float32Array;
}

/** Exact top k by cosine; k clamps to the number of candidates. */
export function topK(query: Float32Array, candidates: readonly Candidate[], k: number): Scored[] {
  return candidates
    .map(({ bookId, unitId, vector }) => ({ bookId, unitId, score: dot(query, vector) }))
    .toSorted(byCosine)
    .slice(0, Math.max(0, k));
}
