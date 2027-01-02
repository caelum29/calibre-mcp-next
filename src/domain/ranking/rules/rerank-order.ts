// The rerank stage: which items take a pair, and the order its scores give.
import type { Hit, RankedHit, RankingScope } from "../hits.js";
import { byPlace } from "../tie-order.js";
import { RERANK_PAIRS } from "./depth.js";
import type { Fused } from "./fuse-halves.js";
import { isBody, isStrong, placeFirst } from "./matter-tier.js";

/** What the reranker is asked to score, the main candidate first. */
export const candidatesOf = <H>({ hit, second }: Fused<H>): H[] => (second === undefined ? [hit] : [hit, second]);

/** The item as it leaves the ranking, without its extra candidate. */
export const withoutSecond = <H>({ second: _second, ...item }: Fused<H>): RankedHit<H> => item;

/**
 * The items to rerank: the longest prefix whose candidates fit the cap. A later item that would fit is not
 * pulled forward. Strong matter takes no pair, unless there is nothing else: then its scores show a weak match.
 */
export function admit<H extends Hit>(fused: readonly Fused<H>[]): Fused<H>[] {
  const notStrong = fused.filter(({ hit }) => !isStrong(hit));
  const admitted: Fused<H>[] = [];
  let pairs = 0;
  for (const item of notStrong.length > 0 ? notStrong : fused) {
    pairs += candidatesOf(item).length;
    if (pairs > RERANK_PAIRS) break;
    admitted.push(item);
  }
  return admitted;
}

/** Each item by its best candidate's score; on equal scores the main candidate stays. */
function byBestCandidate<H extends Hit>(head: readonly Fused<H>[], scores: readonly number[]): RankedHit<H>[] {
  const unread = scores.values();
  return head
    .map((item) => {
      const scored = candidatesOf(item).map((hit) => ({ hit, rerankScore: unread.next().value ?? 0 }));
      return {
        ...withoutSecond(item),
        ...scored.reduce((main, other) => (other.rerankScore > main.rerankScore ? other : main)),
      };
    })
    .toSorted((a, b) => b.rerankScore - a.rerankScore || byPlace(a.hit, b.hit));
}

/** What `admit` chose, in the order of `scores`, then the rest in fused order with strong matter last. */
export function orderByRerank<H extends Hit>(
  { fused, head }: { fused: readonly Fused<H>[]; head: readonly Fused<H>[] },
  scores: readonly number[],
  scope: RankingScope,
): RankedHit<H>[] {
  const reranked = new Set(head);
  const rest = fused.filter((item) => !reranked.has(item)).map(withoutSecond);
  const ordered = [...byBestCandidate(head, scores), ...placeFirst(rest, (hit) => !isStrong(hit))];
  // Inside one Book a preface that answers keeps its place; among Books it stands behind every body Book.
  return scope === "books" ? placeFirst(ordered, isBody) : ordered;
}
