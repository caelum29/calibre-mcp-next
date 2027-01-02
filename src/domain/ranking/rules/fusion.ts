// Reciprocal Rank Fusion (Cormack, SIGIR'09), ported from the Old server's src/semantic/fusion.ts: lists are
// merged by rank alone, since a cosine in [-1, 1] and FTS5's bm25, which is negative, share no scale.

/** RRF constant. 60 is the canonical value from the original paper; dampens top-rank dominance. */
export const RRF_K = 60;

/** One fused result: the shared id (a Book's, or a unit's inside one Book) + score. */
export interface FusedItem {
  id: number;
  score: number;
}

/**
 * Fuse ranked id lists via RRF. Each input is an array of ids ordered best-first; ranks are
 * 1-based. An id present in several lists accumulates their contributions. Returns all fused
 * ids sorted by descending RRF score, equal scores by ascending id (a total order, not
 * first-seen, so swapping the input lists can't reorder ties).
 *
 * `weights[i]` scales list i's contribution (a missing entry counts as 1); weight 0 behaves exactly as if the list were absent.
 */
export function rrfFuse(rankings: number[][], k: number = RRF_K, weights?: number[]): FusedItem[] {
  const scores = new Map<number, number>();
  for (const [i, list] of rankings.entries()) {
    const w = weights?.[i] ?? 1;
    if (w === 0) continue; // a zero-weight list contributes nothing — not even to the id union
    for (const [rank, id] of list.entries()) {
      scores.set(id, (scores.get(id) ?? 0) + w / (k + rank + 1));
    }
  }
  return [...scores.entries()].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score || a.id - b.id);
}
