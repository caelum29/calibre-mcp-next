// When a result is a weak match. The best cosine and the best rerank score are two signals: either alone is enough.
import type { Hit, RankedHit, RankingScope } from "../hits.js";
import { isBody } from "./matter-tier.js";

// On the Old server's live library 0.3 flags about 3% of the correct answers and every query without one.
const RERANK_FLOOR = 0.3;
const COSINE_FLOOR = 0.78;

/** Whether the hits are a weak match, and the two scores that decide it. */
export interface Confidence {
  maxCosine?: number;
  maxRerank?: number;
  lowConfidence: boolean;
}

function best<H>(hits: readonly RankedHit<H>[], score: "cosine" | "rerankScore"): number | undefined {
  const scores = hits.flatMap(({ [score]: value }) => (value === undefined ? [] : [value]));
  return scores.length > 0 ? Math.max(...scores) : undefined;
}

/** The confidence in `hits`, the list as it is shown. */
export function confidenceOf<H extends Hit>(hits: readonly RankedHit<H>[], scope: RankingScope): Confidence {
  const maxCosine = best(hits, "cosine");
  // Among Books the agent sees the body Books first: a preface placed behind them cannot vouch for them.
  const shownFirst = scope === "books" ? hits.filter(({ hit }) => isBody(hit)) : hits;
  const maxRerank = best(shownFirst, "rerankScore") ?? best(hits, "rerankScore");
  // The floor was measured on Chunks, and the cosines of short Captions lie on another scale.
  const cosineLow = scope !== "figures" && maxCosine !== undefined && maxCosine < COSINE_FLOOR;
  return {
    ...(maxCosine === undefined ? null : { maxCosine }),
    ...(maxRerank === undefined ? null : { maxRerank }),
    lowConfidence: cosineLow || (maxRerank !== undefined && maxRerank < RERANK_FLOOR),
  };
}
