// The confidence signals beside the lists: a moved rerank floor or cosine changes what a client is told while
// every list stays equal. A Baseline list is compared on the signals its file holds, which the hash tier's does not.

import { listKey, type RankedList } from "./list-diff.js";
import type { Answer } from "./ranking.js";

// the Old server's tolerance for the best cosine of a list
const SCORE_EPSILON = 0.01;

/** A list of a Baseline file with the signals it was frozen with. `flagged` is what a query with no answer holds. */
export interface BaselineList extends RankedList {
  maxScore?: number | undefined;
  reranked?: boolean | undefined;
  lowConfidence?: boolean | undefined;
  flagged?: boolean | undefined;
}

/** Each signal of `base` that `answer` does not repeat, one line each. */
export function signalDrops(base: BaselineList, answer: Answer): string[] {
  // a list with no hits says nothing about its confidence
  if (base.retrieved.length === 0) return [];
  const name = `${listKey(base.mode, base.id)} (${base.kind})`;
  const drops: string[] = [];
  const moved = (what: string, was: unknown, is: unknown) => drops.push(`${name}: ${what} changed: ${was} → ${is}`);
  // the keyword half has no cosine and is never reranked
  if (base.mode !== "keyword") {
    const { maxScore, reranked } = base;
    const { maxCosine = Number.NaN } = answer;
    if (maxScore !== undefined && !(Math.abs(maxCosine - maxScore) <= SCORE_EPSILON)) {
      moved("best cosine", maxScore, answer.maxCosine ?? "(none)");
    }
    if (reranked !== undefined && reranked !== answer.reranked) moved("reranked", reranked, answer.reranked);
  }
  const low = base.lowConfidence ?? base.flagged;
  if (low !== undefined && low !== answer.lowConfidence) moved("low confidence", low, answer.lowConfidence);
  return drops;
}
