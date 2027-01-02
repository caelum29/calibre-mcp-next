// The order of a search's hits, from the two halves of the Index to the list an agent gets, ported from
// the Old server's src/semantic/retrieve.ts. The models run between the two steps: startRanking names
// what to rerank, finishRanking takes the scores.
import type { Halves, Hit, RankedHit, RankingRequest } from "./hits.js";

/** A ranking that waits for the reranker's scores of `pairs`, in their order. */
export interface OpenRanking<H> {
  request: RankingRequest;
  /** What to score against the question; empty when nothing is to be reranked. */
  pairs: readonly H[];
}

/** The hits in their final order, whether the rerank ordered them, and how far to trust them. */
export interface Ranking<H> {
  hits: RankedHit<H>[];
  reranked: boolean;
  maxCosine?: number;
  maxRerank?: number;
  lowConfidence: boolean;
}

/** How many hits to ask each half for. */
export function halfDepth(_request: RankingRequest): number {
  throw new Error("not implemented");
}

/** Rank what the halves found and name the candidates to rerank. */
export function startRanking<H extends Hit>(_halves: Halves<H>, _request: RankingRequest): OpenRanking<H> {
  throw new Error("not implemented");
}

/** The final order, from the scores of `open.pairs`; without scores the fused order stays. */
export function finishRanking<H extends Hit>(_open: OpenRanking<H>, _scores?: readonly number[]): Ranking<H> {
  throw new Error("not implemented");
}
