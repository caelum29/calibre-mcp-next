// The order of a search's hits, from the two halves of the Index to the list an agent gets, ported from
// the Old server's src/semantic/retrieve.ts. The models run between the two steps: startRanking names
// what to rerank, finishRanking takes the scores.
import type { Halves, Hit, RankedHit, RankingRequest } from "./hits.js";
import { type Confidence, confidenceOf } from "./rules/confidence.js";
import { canRerank, halfDepth, keywordChunkDepth } from "./rules/depth.js";
import { type Fused, rankHalves } from "./rules/fuse-halves.js";
import { isBody, placeFirst } from "./rules/matter-tier.js";
import { admit, candidatesOf, orderByRerank, withoutSecond } from "./rules/rerank-order.js";

export { halfDepth, keywordChunkDepth };

/** A ranking that waits for the reranker's scores of `pairs`, in their order. */
export interface OpenRanking<H> {
  request: RankingRequest;
  /** Every item in fused order. */
  fused: readonly Fused<H>[];
  /** The items `pairs` comes from. */
  head: readonly Fused<H>[];
  /** What to score against the question; empty when nothing is to be reranked. */
  pairs: readonly H[];
}

/** The hits in their final order, whether the rerank ordered them, and how far to trust them. */
export interface Ranking<H> extends Confidence {
  hits: RankedHit<H>[];
  reranked: boolean;
}

/** Rank what the halves found and name the candidates to rerank. */
export function startRanking<H extends Hit>(halves: Halves<H>, request: RankingRequest): OpenRanking<H> {
  const fused = rankHalves(halves, request);
  const head = canRerank(request) ? admit(fused) : [];
  return { request, fused, head, pairs: head.flatMap(candidatesOf) };
}

/**
 * The final order, from the scores of `open.pairs`. Without scores (no reranker, or it failed) the fused
 * order stays, body text first. The list is cut last, so that other matter takes no body hit's place.
 */
export function finishRanking<H extends Hit>(open: OpenRanking<H>, scores?: readonly number[]): Ranking<H> {
  const { request, fused, pairs } = open;
  const reranked = scores !== undefined && pairs.length > 0;
  const ordered = reranked ? orderByRerank(open, scores, request.scope) : placeFirst(fused.map(withoutSecond), isBody);
  const hits = ordered.slice(0, request.limit);
  return { hits, reranked, ...confidenceOf(hits, request.scope) };
}
